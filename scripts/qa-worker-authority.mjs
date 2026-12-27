import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createServer } from 'node:http';
import { chromium } from 'playwright';
import { startLocalRelay } from '../server/local.js';
import { serveGitSnapshot } from './vendor/bloom-reference/multiplayer-qa/git-snapshot-server.mjs';
import { runMixedCompatibility } from './vendor/bloom-reference/multiplayer-qa/mixed-compat.mjs';
import { soulmoriPeer } from './qa-multiplayer-peer.mjs';
const { values } = parseArgs({
    options: {
        'gamekit-dir': { type: 'string' },
        'browser-executable': { type: 'string' },
        mode: { type: 'string', default: 'shared' },
    },
});
const dir = fileURLToPath(new URL('..', import.meta.url));
if (!values['gamekit-dir'] || !['shared', 'transfer', 'inline'].includes(values.mode))
    throw Error(
        'Use --gamekit-dir <released GameKit v0.69.0 folder> [--mode shared|transfer|inline]',
    );
const sdk = resolve(values['gamekit-dir']);
const hashes = {
    'simulation-host.js': '577f4bebebd85d0c9800f15c36c376bf2736f4fb6f150483d92aabceda43d9c7',
    'simulation-host-worker.js': '3c02962c933f83d21c74cb93a35757b6e3c1b9f2da65604569458e2ce60668d3',
};
for (const [file, sha] of Object.entries(hashes)) {
    assert.equal(
        createHash('sha256')
            .update(await readFile(resolve(sdk, file)))
            .digest('hex'),
        sha,
        file,
    );
}
const relay = await startLocalRelay({ port: 0 });
const base = await serveGitSnapshot({
    cwd: dir,
    ref: 'c069b305e07ce4ab13cad4043ccb7844c28249a3',
    allow: (path) => path === 'index.html' || path.startsWith('src/'),
});
const html = `<!doctype html><script type="module">
import {createSimulationHost} from '/simulation-host.js';
import {RaidLoadout,SLOT} from '/src/progression/model.js';
import {RAID_FRAME_BYTES, RaidFrameCodec, RAID_POSE} from '/src/raid/raid-worker-frame.js';
const loadout=Object.fromEntries(Object.keys(SLOT).map(slot=>[slot,null]));
const host=await createSimulationHost({runtimeModuleUrl:new URL('/src/raid/raid-worker-runtime.js',location.href), frameBytes:RAID_FRAME_BYTES, mode:'${values.mode}',
init:{dungeonTier:1, launchSeed:17, launchProfile:RaidLoadout.validateRaidLoadout(loadout,'feather'), diagnostic:true, connection:{healthUrl:'${relay.url}/health',tier:1,meta:{loadout, look:'feather',guest:{nickname:'Worker proof'},freshLoot:true}}},
onError(error) { window.workerError=String(error); console.error(error); },
onEvent(e) { window.events.push(e); if(e.type==='scene') window.epoch=e.epoch; if(e.type==='status') window.generation=e.generation;  },
});
window.events=[]; window.host=host; window.frames=0;
function paint() {
 host.readFrame(bytes=>{
   const frame=RaidFrameCodec.visitRaidWorkerFrame(bytes,window.epoch,(kind,id,visible,pose)=>{ if(kind===RAID_POSE.archer && visible) window.actors.set(id,[pose[0],pose[2]]); });
   if(frame) { window.current=frame; window.frames++; }
 });
}
window.actors=new Map(); setInterval(paint,16); host.send({type:'open'});
</script>`;
const server = createServer(async (rq, rs) => {
    const path = new URL(rq.url, 'http://127.0.0.1').pathname;
    try {
        if (path !== '/' && !path.startsWith('/src/') && !Object.hasOwn(hashes, path.slice(1))) {
            rs.writeHead(404).end();
            return;
        }
        const data =
            path === '/'
                ? html
                : path.startsWith('/src/')
                  ? await readFile(resolve(dir, '.' + path))
                  : await readFile(resolve(sdk, '.' + path));
        rs.writeHead(200, {
            'Content-Type': path === '/' ? 'text/html' : 'text/javascript',
            'Cross-Origin-Opener-Policy': 'same-origin',
            'Cross-Origin-Embedder-Policy': 'require-corp',
            'Cache-Control': 'no-store',
        }).end(data);
    } catch (err) {
        rs.writeHead(404).end();
    }
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const browser = await chromium.launch({
    executablePath: values['browser-executable'],
    args: [
        '--use-angle=swiftshader',
        '--enable-unsafe-swiftshader',
        '--disable-renderer-backgrounding',
        '--disable-backgrounding-occluded-windows',
        '--disable-background-timer-throttling',
    ],
});
const opts = {
    viewport: { width: 430, height: 530 },
    reducedMotion: 'reduce',
    serviceWorkers: 'block',
};
const a = await browser.newPage(opts);
const b = await browser.newPage(opts);
const errs = [];
b.on('pageerror', (e) => {
    errs.push(e.message);
    console.log('pageerror', e.message);
});
a.on('pageerror', (e) => {
    errs.push(e.message);
    console.log('baseline-error', e.message);
});
b.on('console', (msg) => {
    if (msg.type() === 'error') console.log('candidate-error', msg.text());
});
for (const p of [a, b]) {
    await p.route(
        (url) => ['http:', 'https:'].includes(url.protocol) && url.hostname !== '127.0.0.1',
        (r) => r.abort('blockedbyclient'),
    );
    await p.routeWebSocket(
        (url) => url.hostname !== '127.0.0.1',
        (ws) => ws.close({ code: 1008, reason: 'loopback only' }),
    );
}
const checkpoint = async (page, target) => {
    const id = await page.evaluate((tick) => {
        const id = crypto.randomUUID();
        host.send({ type: 'checkpoint', id, tick });
        return id;
    }, target);
    await page.waitForFunction(
        (id) => window.events.some((e) => e.id === id) || window.workerError,
        id,
        { timeout: 15000 },
    );
    const state = await page.evaluate((id) => window.events.find((e) => e.id === id)?.state, id);
    return state ? { tick: state.simTick, state } : null;
};
console.log('relay', relay.url, 'baseline', base.url);
const candidate = {
    async open() {
        console.log('baseline ready; candidate starts');
        await b.bringToFront();
        await b.goto('http://127.0.0.1:' + server.address().port);
        b.on('worker', (w) => console.log('worker launched', w.url()));
        await b.waitForFunction(
            () =>
                (window.events?.findLast((e) => e.type === 'status')?.generation === 2 &&
                    window.current) ||
                window.workerError,
            null,
            { timeout: 45000 },
        );
        assert.deepEqual(
            await b.evaluate(() => [host.mode, crossOriginIsolated, window.workerError ?? null]),
            [values.mode, true, null],
        );
    },
    seat: () => b.evaluate(() => events.find((e) => e.type === 'seat').playerId),
    currentTick: () => b.evaluate(() => Math.ceil((window.current?.tick ?? 0) / 2) * 2),
    capture: (target) => checkpoint(b, target),
    async waitForRoster(ids) {
        const state = await checkpoint(b, (await this.currentTick()) + 20);
        assert.deepEqual(state.state.players.map((p) => p.id).sort(), [...ids].sort());
    },
    async move() {
        const id = await this.seat();
        function position(state) {
            const { unitId } = state.players.find((p) => p.id === id);
            return state.units.find((u) => u.id === unitId).poses.root.position;
        }
        const before = await checkpoint(b, (await this.currentTick()) + 12);
        await b.evaluate(() =>
            host.send({
                type: 'controls',
                generation,
                edge: null,
                held: Uint8Array.of(255, 128, 0),
            }),
        );
        const moved = await checkpoint(b, (await this.currentTick()) + 24);
        await b.evaluate(() =>
            host.send({
                type: 'controls',
                generation,
                edge: null,
                held: Uint8Array.of(128, 128, 0),
            }),
        );
        assert.equal(moved.state.players.find((p) => p.id === id).participant.x, 255);
        const [x, , z] = position(moved.state);
        const [px, , pz] = position(before.state);
        return Math.hypot(x - px, z - pz);
    },
    async reconnect() {
        const before = await b.evaluate(() => window.generation);
        await b.evaluate(() => host.send({ type: 'suspend' }));
        await b.waitForFunction(
            (before) =>
                window.events?.findLast((e) => e.type === 'status')?.generation >= before + 3,
            before,
            { timeout: 25000 },
        );
    },
    async checkErrors() {
        assert.deepEqual(errs, []);
    },
};
try {
    const result = await runMixedCompatibility({
        baseline: soulmoriPeer({
            page: a,
            label: 'old-production',
            origin: base.url,
            relay: relay.url,
            fullRender: false,
            networkOnly: true,
        }),
        candidate,
        leadTicks: 56,
        captureAttempts: 5,
        checkpoint: console.log,
    });
    console.log(
        JSON.stringify(
            {
                result,
                mode: await b.evaluate(() => host.mode),
                readFrames: await b.evaluate(() => frames),
            },
            null,
            2,
        ),
    );
} catch (e) {
    console.error(e);
    console.error(
        await b
            .evaluate(() => ({
                events: window.events
                    ?.filter((e) => e.type === 'status' || e.type === 'join-error')
                    .slice(-15),
                frames: window.frames,
                current: window.current,
                epoch: window.epoch,
                ready: window.ready,
                workerError: window.workerError,
            }))
            .catch(() => null),
    );
    process.exitCode = 1;
} finally {
    await browser.close();
    await Promise.all([base.close(), relay.close(), new Promise((r) => server.close(r))]);
}

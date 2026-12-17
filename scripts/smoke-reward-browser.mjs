import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';
import { build } from 'esbuild';
import { startLocalRelay } from '../server/local.js';
import { RAID_COMPATIBILITY } from '../src/raid/network-settings.js';
import { isolateMixedRendering } from './qa-multiplayer-paint.mjs';

// Run serially against a dedicated Preview SHA. This test uses the ordinary
// tier-1 matchmaking directory; there is no proprietary test room allocator.
const { values: args } = parseArgs({
    options: {
        commit: { type: 'string' },
        local: { type: 'string' },
        'browser-executable': { type: 'string' },
    },
});
assert(
    Boolean(args.commit) !== Boolean(args.local),
    'Specify --commit <Preview SHA> or --local <loopback Workerd URL>',
);
if (args.commit) assert.match(args.commit, /^[a-f0-9]{40}$/u);
const upstream = new URL(
    args.local ??
        `https://gamekit-failover-${args.commit.slice(0, 8)}-bloom-soulmori-gamekit.byh-playground.workers.dev`,
);
if (args.local) {
    assert.equal(upstream.protocol, 'http:');
    assert(
        ['127.0.0.1', 'localhost'].includes(upstream.hostname),
        'Local Workerd must bind loopback',
    );
    assert(upstream.port && !upstream.username && !upstream.password);
}
const health = await fetch(new URL('/health', upstream), {
    redirect: 'error',
    signal: AbortSignal.timeout(12_000),
});
assert(health.ok);
const identity = await health.json();
assert.equal(identity.available, true);
assert.equal(identity.protocol, RAID_COMPATIBILITY.protocol);
assert.equal(identity.version, RAID_COMPATIBILITY.version);
if (args.commit) assert.equal(identity.commit, args.commit);
console.log('isolated recovery relay', upstream.origin, identity);

// This plugin modifies only the temporary in-memory QA worker bundle. The normal
// runtime, raid inputs, room protocol and save storage stay unchanged.
const fixture = String.raw`
function initializeRewardFixture(world, { membership }) {
    const gone = membership.find((entry) => entry.type === 'offline')?.playerId;
    if (!gone || !world.dungeon.dungeon.active) return;
    const snapshot = world.checkpoint();
    if (snapshot.dungeon.route.path.length || snapshot.players.length !== 3) return;
    const winner = snapshot.players.filter((p) => p.id !== gone)
        .sort((a, b) => a.unitId - b.unitId)[0];
    const point = snapshot.boss.poses.root.position;
    snapshot.dungeon.route.path = [0, 0, 0, 0, 0];
    snapshot.dungeon.mobs = [];
    snapshot.dungeon.bolts = [];
    delete snapshot.dungeon.trap;
    snapshot.boss.fields.hp = 1;
    snapshot.boss.fields.state = 'DOWN';
    snapshot.boss.fields.downTimer = 1200;
    snapshot.boss.action = null;
    snapshot.arrows = [];
    for (const seat of snapshot.players) {
        const unit = snapshot.units.find(({ id }) => id === seat.unitId);
        Object.assign(unit.fields, { emergence: 0, emergenceKind: null, airborne: false });
        unit.poses.root.position = seat.id === winner.id
            ? [point[0], 0, point[2] + 4]
            : [point[0] + 14, 0, point[2] + 9];
    }
    world.restore(snapshot);
}
`;
const runtime = await build({
    entryPoints: ['src/raid/raid-worker-runtime.js'],
    bundle: true,
    format: 'esm',
    minify: true,
    write: false,
    plugins: [
        {
            name: 'isolated-reward-scene',
            setup(builder) {
                builder.onLoad({ filter: /raid-worker-runtime\.js$/ }, async ({ path }) => {
                    const source = await readFile(path, 'utf8');
                    const marker = '    const online = createAuthorityConnection({';
                    assert.equal(source.split(marker).length, 2);
                    const wrapper = [
                        '    const productionTick = world.tick;',
                        '    world.tick = (commands, frame) => {',
                        '        initializeRewardFixture(world, frame);',
                        '        return productionTick(commands, frame);',
                        '    };',
                    ].join('\n');
                    return {
                        loader: 'js',
                        contents: fixture + source.replace(marker, wrapper + '\n' + marker),
                    };
                });
            },
        },
    ],
});
const assets = await startLocalRelay({
    port: 0,
    packagedRuntime: runtime.outputFiles[0].contents,
});
assets.setAvailable(false);
const source = new URL(assets.url);
const browser = await chromium.launch({
    executablePath: args['browser-executable'] ?? process.env.CHROMIUM_EXECUTABLE_PATH,
    args: [
        '--disable-background-timer-throttling',
        '--disable-renderer-backgrounding',
        '--disable-backgrounding-occluded-windows',
        '--enable-unsafe-swiftshader',
    ],
});

async function metrics(page) {
    return page.evaluate(() => {
        const v = globalThis.__soulmoriWorkerView;
        return v
            ? {
                  id: v.playerId,
                  mode: v.mode,
                  ready: v.ready,
                  tick: v.confirmedTick,
                  authority: v.authority,
              }
            : null;
    });
}

async function ready(page) {
    await page.waitForFunction(
        () => {
            const v = globalThis.__soulmoriWorkerView;
            return v?.ready && v.player;
        },
        null,
        { timeout: 45_000, polling: 100 },
    );
    const state = await metrics(page);
    assert.equal(state.mode, 'shared');
    return state;
}

async function openClient() {
    const context = await browser.newContext({
        viewport: { width: 390, height: 750 },
        reducedMotion: 'reduce',
        serviceWorkers: 'block',
    });
    await context.route(
        (url) =>
            ['http:', 'https:'].includes(url.protocol) &&
            ![source.origin, upstream.origin].includes(url.origin),
        (route) => route.abort('blockedbyclient'),
    );
    await context.route(new URL('/health', upstream).href, (route) =>
        route.fulfill({
            json: identity,
            headers: {
                'access-control-allow-origin': '*',
                'cross-origin-resource-policy': 'cross-origin',
            },
        }),
    );
    await context.routeWebSocket(
        (url) =>
            url.protocol !== (upstream.protocol === 'https:' ? 'wss:' : 'ws:') ||
            url.host !== upstream.host,
        (socket) => socket.close({ code: 1008, reason: 'Selected isolated relay only' }),
    );
    await context.addInitScript(() => {
        globalThis.RTCPeerConnection = class UnavailableRtc {
            constructor() {
                throw new Error('Fixture requires the Worker fallback route');
            }
        };
    });
    const page = await context.newPage();
    const errors = [];
    const sockets = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('websocket', (socket) => sockets.push(socket.url()));
    const painted = await isolateMixedRendering(page, source.origin);
    const url = new URL('/', source);
    url.search = new URLSearchParams({
        debug: '1',
        preview: '0',
        qaGraphics: '1',
        relay: new URL('/health', upstream).href,
    });
    await page.goto(url.href, { waitUntil: 'domcontentloaded' });
    await page.locator('.main-play').click({ timeout: 45_000 });
    const state = await ready(page).catch(async (error) => {
        console.error(
            'ready failure',
            await metrics(page),
            errors,
            sockets,
            await page
                .locator('body')
                .innerText()
                .catch(() => null),
        );
        throw error;
    });
    painted();
    console.log('real shared worker ready', state);
    return { context, page, state, sockets, errors };
}

async function stored(page, hasItem, isSettled = false) {
    const deadline = Date.now() + 14_000;
    while (Date.now() < deadline) {
        const value = await page.evaluate(
            () =>
                new Promise((resolve, reject) => {
                    const req = indexedDB.open('soulmori-v1');
                    req.onerror = () => reject(req.error);
                    req.onsuccess = () => {
                        const db = req.result;
                        if (!db.objectStoreNames.contains('profiles')) {
                            db.close();
                            resolve(null);
                            return;
                        }
                        const get = db
                            .transaction('profiles')
                            .objectStore('profiles')
                            .get('progress');
                        get.onerror = () => {
                            db.close();
                            reject(get.error);
                        };
                        get.onsuccess = () => {
                            db.close();
                            resolve(get.result);
                        };
                    };
                }),
        );
        if (
            value &&
            Boolean(value.items.length) === hasItem &&
            (!isSettled || value.lastResult?.status === 'cleared')
        )
            return value;
        await new Promise((resolve) => setTimeout(resolve, 40));
    }
    throw Error('Persisted inventory did not reach expected state: ' + hasItem);
}

const clients = [];
try {
    for (let i = 0; i < 3; i++) clients.push(await openClient());
    const [primary, winner, donor] = clients;
    const old = await metrics(primary.page);
    assert(old.authority?.epoch === 0 && old.authority.hostId === old.id);
    assert(
        clients.every(({ state }) => state.authority.roomId === old.authority.roomId),
        'fixture clients must all be the only participants in one new room',
    );
    const initial = await stored(winner.page, false);
    assert(initial.run && initial.items.length === 0);
    await primary.page.close({ runBeforeUnload: false });
    await winner.page.waitForFunction(
        ({ roomId }) => {
            const v = globalThis.__soulmoriWorkerView;
            return (
                v?.authority?.roomId === roomId &&
                v.authority.epoch > 0 &&
                v.authority.hostKind === 'server' &&
                v.ready &&
                v.confirmedTick > v.authority.nextTick
            );
        },
        old.authority,
        { timeout: 15_000 },
    );
    const after = await metrics(winner.page);
    const samples = await winner.page.evaluate(() => {
        const v = globalThis.__soulmoriWorkerView;
        return v.captureWindow(v.confirmedTick, 10);
    });
    const chest = samples.find((sample) => sample.boss.fields.hp === 0 && sample.loot.drops.length);
    assert(chest && chest.loot.drops.length === 1, 'Real auto-attack must create one boss chest');
    assert.equal((await stored(winner.page, false)).items.length, 0);
    console.log('confirmed boss chest before pickup', chest.simTick, chest.loot.drops[0]);
    await winner.page.reload({ waitUntil: 'domcontentloaded' });
    const same = await ready(winner.page);
    assert.equal(same.id, after.id, 'Reload changed seat');
    assert.equal(same.authority.roomId, after.authority.roomId, 'Reload changed raid');
    assert(same.tick >= after.tick);
    console.log('same seat restored for pickup', same);
    await winner.page.locator('#canvas-container canvas').focus({ timeout: 8000 });
    await winner.page.keyboard.down('w');
    await winner.page.keyboard.down('d');
    const earned = await stored(winner.page, true);
    await winner.page.keyboard.up('d');
    await winner.page.keyboard.up('w');
    assert.equal(earned.items.length, 1);
    assert.equal(earned.run?.id ?? earned.lastResult?.id, initial.run.id);
    const item = earned.items[0];
    console.log('confirmed pickup persisted', item.id);
    const loser = await stored(donor.page, false);
    assert.equal(loser.items.length, 0, 'Competing seat received the same item');
    const settled = await stored(winner.page, true, true);
    assert.deepEqual(settled.items, [item]);
    assert.equal(settled.clears[0], 1);
    assert.deepEqual(settled.lastResult?.items, [item.id]);
    // The final chest closes the raid. Once settled, a fresh page must present
    // the same persisted inventory rather than try to rejoin the finished seat.
    await winner.page.reload({ waitUntil: 'domcontentloaded' });
    const reloadedSave = await stored(winner.page, true, true);
    assert.deepEqual(reloadedSave.items, settled.items);
    assert.deepEqual(reloadedSave.lastResult, settled.lastResult);
    assert.equal(reloadedSave.revision, settled.revision);
    for (const client of clients) {
        assert.deepEqual(client.errors, []);
        assert(
            client.sockets.length &&
                client.sockets.every((entry) => new URL(entry).host === upstream.host),
        );
    }
    console.log(
        'PASS: shared Worker host loss, real bow/boss/chest/pickup, IndexedDB and same-seat reload',
        {
            before: old,
            fallback: after,
            reloaded: same,
            item: item.id,
            savedRevision: settled.revision,
        },
    );
} catch (error) {
    for (const entry of clients.filter(({ page }) => !page.isClosed())) {
        console.log('reward failure diagnostics', await metrics(entry.page), entry.errors);
        console.log(
            'result UI',
            await entry.page
                .locator('#raid-result')
                .innerText()
                .catch(() => null),
        );
    }
    throw error;
} finally {
    await browser.close();
    await assets.close();
}

// Run with node scripts/smoke-boss-motion.mjs. Sample the actual displayed
// bear in a live R4 rehearsal and two independently connected Chrome contexts.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { startLocalRelay } from '../server/local.js';

const relay = await startLocalRelay({ port: 0 });
const errors = [];
let browser;
const stop = setTimeout(() => {
    console.error('Boss motion smoke timed out');
    void browser?.close();
}, 90000);
const intervalMs = 7000;

async function open(solo = false) {
    const page = await browser.newPage({ viewport: { width: 960, height: 640 } });
    page.setDefaultTimeout(24000);
    page.on('pageerror', (e) => errors.push(e.stack || e.message));
    for (const icon of ['/favicon.ico', '/pwa/icon-192.png']) {
        await page.route(relay.url + icon, (route) =>
            route.fulfill({ path: join(import.meta.dirname, '../pwa/icon-192.png') }),
        );
    }
    const query = new URLSearchParams({ debug: 1, relay: relay.url + '/health' });
    if (solo) {
        query.set('scene', 'R4');
        query.set('tier', 1);
    }
    await page.goto(relay.url + '/?' + query);
    if (!solo) await page.locator('.main-play').waitFor();
    return page;
}

async function start(page, online) {
    if (online) await page.locator('.main-play').click();
    await page.waitForFunction((online) => {
        if (!window.__soulmoriMotion?.()?.probes?.armL) return false;
        if (!online) return !window.__soulmoriOnline;
        const net = window.__soulmoriOnline;
        return net?.ready && net.checkpoint().players.some((p) => p.id === net.playerId);
    }, online);
}

async function sample(page) {
    return page.evaluate(async (intervalMs) => {
        const frames = [],
            world = [];
        const net = window.__soulmoriOnline;
        const start = performance.now();
        let boundary = -1;
        while (performance.now() - start < intervalMs) {
            const at = await new Promise(requestAnimationFrame);
            const motion = window.__soulmoriMotion();
            // Display refresh can exceed the renderer's frame limit.
            if (frames.at(-1)?.renderFrame !== motion.renderFrame)
                frames.push({ at, ...structuredClone(motion) });
            if (!net || net.confirmedTick === boundary) continue;
            if (!net.ready) throw Error('Disconnected during motion test');
            boundary = net.confirmedTick;
            const cp = net.checkpoint();
            const { action, fields } = cp.boss;
            world.push({
                tick: cp.simTick,
                party: cp.players.map((p) => p.id),
                hp: fields.hp,
                action,
            });
        }
        return { frames, world, stats: document.querySelector('#debug-stats').textContent };
    }, intervalMs);
}

function report(label, { frames, stats }) {
    assert.ok(frames.length > 1, 'No consecutive rendered poses');
    const actions = new Set();
    const jumps = [],
        steps = [];
    let worst = null,
        adjacentPeak = 0,
        repeated = 0,
        subframes = 0,
        movingSubframes = 0;
    for (const [i, f] of frames.entries()) {
        const { probes } = f;
        assert.ok(probes.armL && probes.armR);
        for (const xyz of Object.values(probes))
            assert.ok(xyz.length === 3 && xyz.every(Number.isFinite), 'Invalid joint position');
        for (const key of ['simTick', 'renderFrame', 'seconds', 'yaw', 't', 'armor', 'flash'])
            assert.ok(Number.isFinite(f[key]), 'Invalid ' + key);
        assert.ok(f.t >= 0 && f.t <= 1);
        if (f.kind) actions.add(f.kind);
        if (!i) continue;
        const prev = frames[i - 1];
        assert.ok(f.renderFrame > prev.renderFrame, 'Render frame counter rewound');
        const delta = f.at - prev.at;
        steps.push(delta);
        const jump = Math.max(
            ...['armL', 'armR'].map((k) =>
                Math.hypot(...probes[k].map((v, index) => v - prev.probes[k][index])),
            ),
        );
        jumps.push(jump);
        // A slow paint may skip most of a swing. Track normal 60 Hz
        // transitions separately from those longer gaps.
        if (delta <= 22 && f.renderFrame === prev.renderFrame + 1)
            adjacentPeak = Math.max(adjacentPeak, jump);
        if (jump < 1e-6) repeated++;
        if (prev.simTick === f.simTick) {
            subframes++;
            if (jump >= 1e-6) movingSubframes++;
        }
        if (!worst || jump > worst.jump)
            worst = {
                jump,
                delta,
                from: [prev.kind, prev.phase, prev.t],
                to: [f.kind, f.phase, f.t],
            };
    }
    const last = frames.at(-1);
    const seconds = (last.at - frames[0].at) / 1000;
    const percentile = (xs, p) => xs.sort((x, y) => x - y)[Math.floor((xs.length - 1) * p)];
    const round = (x) => Number(x.toFixed(3));
    console.log(
        label,
        JSON.stringify({
            frames: frames.length,
            renderHz: round((last.renderFrame - frames[0].renderFrame) / seconds),
            tickHz: round((last.simTick - frames[0].simTick) / seconds),
            frameP95ms: round(percentile(steps, 0.95)),
            repeated,
            subframes,
            movingSubframes,
            adjacentPeak: round(adjacentPeak),
            jumpP95: round(percentile(jumps, 0.95)),
            worst,
            actions: [...actions],
            stats: stats.split('\n')[1],
        }),
    );
    assert.ok(steps.length > 0 && seconds > 0 && last.simTick > frames[0].simTick);
    assert.ok(actions.size >= 2 && worst.jump > 0, 'Missing attack motion');
    // c469eb1 jumped ~6.17 world units in one 16.7 ms frame at SLAM.
    assert.ok(adjacentPeak < 6, 'One-frame paw teleport');
    if (subframes > 0) assert.ok(movingSubframes > 0, 'Bear frozen between simulation ticks');
    assert.ok(stats.includes('drawCalls'), 'Missing renderer telemetry');
}

try {
    browser = await chromium.launch({
        channel: 'chrome',
        args: [
            '--use-angle=d3d11',
            '--enable-gpu',
            '--ignore-gpu-blocklist',
            '--disable-background-timer-throttling',
            '--disable-renderer-backgrounding',
        ],
    });
    const solo = await open(true);
    await start(solo, false);
    const gpu = await solo.evaluate(() => {
        const gl = document.createElement('canvas').getContext('webgl2');
        return gl.getParameter(
            gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL,
        );
    });
    assert.doesNotMatch(gpu, /swiftshader|llvmpipe/i);
    console.log(browser.version(), gpu);
    report('R4', await sample(solo));
    await solo.screenshot({
        style: '#debug-stats{visibility:hidden}',
        path: join(tmpdir(), 'soulmori-bear-motion.png'),
    });
    await solo.close();

    const [a, b] = await Promise.all([open(), open()]);
    await start(a, true);
    await a.waitForFunction(() => window.__soulmoriOnline.confirmedTick > 30);
    await start(b, true);
    const [left, right] = await Promise.all([sample(a), sample(b)]);
    report('Original player', left);
    report('Late joiner', right);
    const peers = new Map(right.world.map((frame) => [frame.tick, frame]));
    const common = left.world.filter((f) => f.party.length === 2 && peers.has(f.tick));
    assert.ok(common.length > 1, 'No advancing common confirmed ticks');
    for (const f of common) assert.deepEqual(f, peers.get(f.tick), 'Combat diverged at ' + f.tick);
    assert.ok(
        common.some((f) => f.action?.phase === 'ACTIVE'),
        'No common confirmed attack',
    );
    console.log('Matching confirmed samples', common.length, common[0].tick, common.at(-1).tick);
    await b.screenshot({
        style: '#debug-stats{visibility:hidden}',
        path: join(tmpdir(), 'soulmori-bear-online.png'),
    });
    assert.deepEqual(errors, []);
} catch (error) {
    console.error(errors);
    throw error;
} finally {
    clearTimeout(stop);
    await browser?.close();
    await relay.close();
}

// Real Chrome, separate IndexedDB and relay identities. No game ticks or combat data are injected.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { startLocalRelay } from '../server/local.js';
import { RAID_COMBAT_TPS, RAID_LIMIT_MS } from '../src/raid/network-settings.js';
import { bossForTier } from '../src/raid/boss-roster.js';

// The wyvern can KO a starter archer in one attack. Join after the fourth
// death to avoid a long idle fight and leave the helper with spare revives.
const tier = 4;
const relay = await startLocalRelay({ port: 0 });
const health = relay.url + '/health';
const query = new URLSearchParams({ debug: 1, relay: health });
const errors = [];
const start = Date.now();
const log = (...args) => console.log(Math.round((Date.now() - start) / 1000) + 's', ...args);
let browser;
const clients = [];
const limit = setTimeout(() => {
    console.error('Shared raid timed out');
    void browser?.close();
}, 75000);

async function openClient(look) {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    clients.push(page);
    page.setDefaultTimeout(18000);
    page.on('pageerror', (e) => errors.push(e.stack || e.message));
    page.on('dialog', (dialog) => dialog.accept());
    for (const path of ['/favicon.ico', '/pwa/icon-192.png'])
        await page.route(relay.url + path, (route) =>
            route.fulfill({ path: join(import.meta.dirname, '../pwa/icon-192.png') }),
        );
    await page.goto(health);
    await page.evaluate(
        async ({ tier, look }) => {
            const { createProgressSave } = await import('/src/progression/storage.js');
            const save = createProgressSave(() => 42);
            await save.load();
            await save.update((p) => {
                p.clears.fill(1, 0, tier - 1);
                p.look = look;
            });
        },
        { tier, look },
    );
    await page.goto(relay.url + '/?' + query);
    await page.locator('.main-play').waitFor();
    return page;
}

async function enter(page) {
    await page.locator('.main-play').click();
    await page.waitForFunction(() => {
        const net = window.__soulmoriOnline;
        return net?.ready && net.checkpoint().players.some((p) => p.id === net.playerId);
    });
    assert.equal(await page.locator('.boss-header strong').innerText(), bossForTier(tier).name);
    return page.evaluate(() => window.__soulmoriOnline.playerId);
}

// Collect a short overlap of confirmed checkpoints. A browser can advance several
// ticks in one paint, so a one-shot request at a single tick can be skipped.
async function observe(page) {
    return page.evaluate(
        () =>
            new Promise((resolve, reject) => {
                const net = window.__soulmoriOnline;
                const frames = [];
                const deadline = performance.now() + 5000;
                function read() {
                    if (!net.ready || performance.now() > deadline)
                        return reject(Error('Connection lost or confirmed ticks stalled'));
                    const state = net.checkpoint();
                    if (frames.at(-1)?.tick !== state.simTick) {
                        const players = state.players.map((p) => ({
                            id: p.id,
                            phase: p.participant.phase,
                            hp: state.units.find((u) => u.id === p.unitId).fields.hp,
                        }));
                        const [m, s] = document
                            .querySelector('#raid-timer')
                            .textContent.split(':')
                            .map(Number);
                        frames.push({
                            tick: state.simTick,
                            shownTick: net.predictedCheckpoint().simTick,
                            clock: m * 60 + s,
                            boss: state.boss.fields,
                            players,
                        });
                    }
                    if (frames.length >= 14) resolve(frames);
                    else requestAnimationFrame(read);
                }
                read();
            }),
    );
}

async function verifyShared(a, b, ids) {
    const [left, right] = await Promise.all([observe(a), observe(b)]);
    const common = left.filter(
        (x) => x.players.length === 2 && right.some((y) => y.tick === x.tick),
    );
    assert.ok(common.length >= 2, 'No advancing common confirmed combat ticks');
    for (const x of common) {
        const y = right.find((y) => y.tick === x.tick);
        assert.ok(Math.abs(x.clock - y.clock) <= 1, 'Shared countdown differs between clients');
        assert.deepEqual(x.boss, y.boss, 'boss diverged at ' + x.tick);
        assert.deepEqual(x.players, y.players, 'party HP diverged at ' + x.tick);
        assert.deepEqual(x.players.map((p) => p.id).sort(), [...ids].sort());
        for (const f of [x, y]) {
            const expected = Math.ceil(RAID_LIMIT_MS / 1000 - f.shownTick / RAID_COMBAT_TPS);
            assert.ok(
                Math.abs(f.clock - expected) <= 1 && f.clock < 300,
                'incorrect shared clock ' + JSON.stringify(f),
            );
        }
    }
    const end = common.at(-1);
    assert.ok(end.boss.hp < end.boss.maxHp && end.boss.hp > 0);
    log('Confirmed overlap', common.length, end.tick, end.clock, end.boss.hp, end.players);
}

async function waitForSpectator(page, id) {
    await page.locator('#spectator-panel').waitFor({ state: 'visible', timeout: 30000 });
    await page.waitForFunction((id) => {
        const net = window.__soulmoriOnline;
        const cp = net.checkpoint();
        return (
            cp.players.find((p) => p.id === id)?.participant.phase === 'eliminated' &&
            cp.players.some(
                (p) =>
                    p.id !== id &&
                    p.nickname &&
                    document.querySelector('#spectator-name').textContent === p.nickname,
            )
        );
    }, id);
    assert.equal(await page.locator('#dash-button').isVisible(), false);
    log('Spectating', await page.locator('#spectator-name').innerText());
}

// Walk the helper to the fallen archer with actual keyboard input. The camera
// maps right to (+X,-Z), and down to (+X,+Z). No simulation setter is used.
async function rescue(a, b, id) {
    const held = new Set();
    const deadline = Date.now() + 16000;
    let progress = 0;
    await b.bringToFront();
    while (Date.now() < deadline) {
        const { phase, delta } = await b.evaluate((id) => {
            const net = window.__soulmoriOnline;
            const cp = net.predictedCheckpoint();
            const fallen = cp.players.find((p) => p.id === id);
            if (fallen.participant.phase === 'alive') return { phase: 'alive' };
            const helper = cp.players.find((p) => p.id === net.playerId);
            const [x, , z] = cp.units.find((u) => u.id === helper.unitId).poses.root.position;
            const [tx, , tz] = cp.units.find((u) => u.id === fallen.unitId).vectors.deathOrigin;
            return { phase: fallen.participant.phase, delta: [tx - x, tz - z] };
        }, id);
        if (phase === 'alive') break;
        const [dx, dz] = delta;
        const move = [];
        if (Math.abs(dx - dz) > 1.7) move.push(dx > dz ? 'ArrowRight' : 'ArrowLeft');
        if (Math.abs(dx + dz) > 1.7) move.push(dx + dz > 0 ? 'ArrowDown' : 'ArrowUp');
        for (const key of held)
            if (!move.includes(key)) {
                await b.keyboard.up(key);
                held.delete(key);
            }
        for (const key of move)
            if (!held.has(key)) {
                await b.keyboard.down(key);
                held.add(key);
            }
        progress = Math.max(
            progress,
            parseInt(await a.locator('#rescue-percent').textContent(), 10),
        );
        await b.waitForTimeout(75);
    }
    for (const key of held) await b.keyboard.up(key);
    assert.ok(progress > 0, 'No visible rescue progress');
    await a.waitForFunction(
        (id) => {
            const cp = window.__soulmoriOnline.checkpoint();
            const p = cp.players.find((p) => p.id === id);
            return (
                p.participant.phase === 'alive' &&
                p.participant.revives === 0 &&
                document.querySelector('#spectator-panel').hidden
            );
        },
        id,
        { timeout: 2500 },
    );
    await a.locator('#dash-button').waitFor({ state: 'visible' });
    log('Rescue returned to play, peak observed progress', progress);
}

try {
    assert.equal(RAID_LIMIT_MS, 300000);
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
    const [a, b] = await Promise.all([openClient('feather'), openClient('bunny')]);
    const first = await enter(a);
    const gpu = await a.evaluate(() => {
        const gl = document.createElement('canvas').getContext('webgl2');
        return gl.getParameter(
            gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL,
        );
    });
    log(browser.version(), gpu);
    assert.doesNotMatch(
        gpu,
        /swiftshader|llvmpipe/i,
        'Hardware WebGL required for this smoke test',
    );
    await a.waitForFunction(
        () => window.__soulmoriOnline.checkpoint().players[0].participant.deaths >= 4,
    );
    const before = await a.evaluate(() => window.__soulmoriOnline.checkpoint().simTick);
    log('Late join after', before, 'ticks');
    const second = await enter(b);
    assert.notEqual(first, second);
    assert.ok((await b.evaluate(() => window.__soulmoriOnline.checkpoint().simTick)) >= before);
    await verifyShared(a, b, [first, second]);
    await waitForSpectator(a, first);
    await a.screenshot({
        style: '#debug-stats{visibility:hidden}',
        path: join(tmpdir(), 'soulmori-spectator.png'),
    });
    await rescue(a, b, first);
    await b.keyboard.down('ArrowRight');
    await waitForSpectator(a, first);
    await b.keyboard.up('ArrowRight');
    const tick = await b.evaluate(() => window.__soulmoriOnline.confirmedTick);
    await a.locator('#raid-exit').click();
    await a.locator('.main-play').waitFor();
    await b.waitForFunction(
        ({ tick, id }) => {
            const net = window.__soulmoriOnline;
            const cp = net?.ready && net.checkpoint();
            return (
                cp &&
                net.confirmedTick > tick &&
                cp.raid.status === 'playing' &&
                cp.players.length === 1 &&
                cp.players[0].id === id
            );
        },
        { tick: tick + RAID_COMBAT_TPS, id: second },
    );
    assert.deepEqual(errors, []);
    log('Spectator left, remaining raid advancing');
} catch (error) {
    for (const page of clients)
        log(
            await page
                .evaluate(() => {
                    const net = window.__soulmoriOnline;
                    const cp = net?.ready && net.checkpoint();
                    return {
                        text: document.body.innerText.slice(0, 400),
                        ready: net?.ready,
                        tick: cp?.simTick,
                        players: cp?.players.map((p) => [
                            p.id,
                            p.participant.phase,
                            p.participant.deaths,
                        ]),
                        close: net?.lastClose,
                    };
                })
                .catch((e) => e.message),
        );
    console.error(errors);
    throw error;
} finally {
    clearTimeout(limit);
    await browser?.close();
    await relay.close();
}

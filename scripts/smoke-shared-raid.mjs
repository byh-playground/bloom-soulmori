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
                            revives: p.participant.revives,
                            souls: state.units
                                .filter((u) => u.isUserSoul && u.ownerId === p.unitId)
                                .map((u) => u.id),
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

function ownedSouls(cp, id) {
    const owner = cp.players.find((p) => p.id === id);
    const souls = cp.units.filter((u) => u.isUserSoul && u.ownerId === owner.unitId);
    const ids = souls.map((u) => u.id).sort((a, b) => a - b);
    assert.equal(ids.length, 5, 'Exactly five normal souls must survive the main soul cycle');
    assert.equal(new Set(ids).size, 5, 'Duplicate normal soul ID');
    assert.equal(new Set(cp.wisps.map((w) => w.soulId)).size, cp.wisps.length, 'Duplicate remnant');
    return ids;
}

async function verifyRescue(page, id, expected) {
    const handle = await page.waitForFunction(
        (id) => {
            const cp = window.__soulmoriOnline.checkpoint();
            return cp.players.find((p) => p.id === id).participant.phase === 'alive' && cp;
        },
        id,
        { timeout: 2500 },
    );
    const cp = await handle.jsonValue();
    await handle.dispose();
    const { participant, unitId } = cp.players.find((p) => p.id === id);
    assert.equal(participant.revives, 5, 'Rescue must restore all five extra lives');
    assert.equal(participant.rescueTicks, 0);
    assert.equal(
        cp.units.filter((u) => u.id === unitId && u.isPlayer && u.fields.hp > 0).length,
        1,
    );
    assert.deepEqual(ownedSouls(cp, id), expected);
}

// Walk the helper to the fallen archer with actual keyboard input. The camera
// maps right to (+X,-Z), and down to (+X,+Z). No simulation setter is used.
async function rescue(a, b, id) {
    const originals = ownedSouls(await a.evaluate(() => window.__soulmoriOnline.checkpoint()), id);
    const held = new Set();
    const deadline = Date.now() + 16000;
    let progress = 0;
    const remnants = new Set();
    let nearby = false;
    let detourUntil;
    await b.bringToFront();
    while (Date.now() < deadline) {
        const { phase, delta, wisps, close, detour } = await b.evaluate((id) => {
            const net = window.__soulmoriOnline;
            const cp = net.checkpoint();
            const fallen = cp.players.find((p) => p.id === id);
            if (fallen.participant.phase === 'alive') return { phase: 'alive' };
            const helper = cp.players.find((p) => p.id === net.playerId);
            const [x, , z] = cp.units.find((u) => u.id === helper.unitId).poses.root.position;
            const [tx, , tz] = cp.units.find((u) => u.id === fallen.unitId).vectors.deathOrigin;
            const owned = cp.wisps.filter((w) =>
                cp.units.some((u) => u.id === w.soulId && u.ownerId === fallen.unitId),
            );
            const distance = ({ position: [wx, , wz] }) => Math.hypot(wx - x, wz - z);
            const nearest = owned.sort((a, b) => distance(a) - distance(b))[0];
            return {
                phase: fallen.participant.phase,
                delta: [tx - x, tz - z],
                wisps: owned.map((w) => w.soulId),
                close:
                    nearest &&
                    helper.participant.phase === 'alive' &&
                    distance(nearest) <= helper.participant.profile.pickup,
                detour: nearest &&
                    helper.participant.revives > 1 && [
                        nearest.position[0] - x,
                        nearest.position[2] - z,
                    ],
            };
        }, id);
        if (phase === 'alive') break;
        // A spectator cannot collect their own remnants. A teammate entering
        // pickup range must not remove them while rescuing the main soul.
        for (const wisp of remnants)
            assert.ok(wisps.includes(wisp), 'Teammate collected a foreign remnant');
        for (const wisp of wisps) remnants.add(wisp);
        nearby ||= Boolean(close);
        // If the owner dropped a remnant nearby, deliberately walk across it
        // first. Locations vary with join timing, so bound this detour.
        if (detour) detourUntil ??= Date.now() + 2300;
        const [dx, dz] = !nearby && detour && Date.now() < detourUntil ? detour : delta;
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
    await Promise.all([a, b].map((page) => verifyRescue(page, id, originals)));
    await a.locator('#spectator-panel').waitFor({ state: 'hidden' });
    await a.locator('#dash-button').waitFor({ state: 'visible' });
    assert.equal(await a.locator('#life-count').innerText(), '5/5');
    log('Rescued on both clients with 5/5, retained IDs', originals, {
        progress,
        remnants: remnants.size,
        nearby,
    });
    return originals;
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
    const originals = await rescue(a, b, first);
    await b.keyboard.down('ArrowRight');
    // The helper may now have fewer remaining lives than the rescued archer.
    // Check the first subsequent death and let whichever player runs out leave.
    const next = await a.waitForFunction((id) => {
        const cp = window.__soulmoriOnline.checkpoint();
        return cp.players.find((p) => p.id === id).participant.revives === 4 && cp;
    }, first);
    assert.deepEqual(ownedSouls(await next.jsonValue(), first), originals);
    await next.dispose();
    const eliminated = await a.waitForFunction(
        () =>
            window.__soulmoriOnline
                .checkpoint()
                .players.find((p) => p.participant.phase === 'eliminated')?.id,
        null,
        { timeout: 30000 },
    );
    const out = await eliminated.jsonValue();
    await eliminated.dispose();
    const [spectator, remaining, remainingId] = out === first ? [a, b, second] : [b, a, first];
    await waitForSpectator(spectator, out);
    await b.keyboard.up('ArrowRight');
    for (const page of [a, b]) {
        const cp = await page.evaluate(() => window.__soulmoriOnline.checkpoint());
        assert.deepEqual(ownedSouls(cp, first), originals);
        ownedSouls(cp, out);
    }
    const tick = await remaining.evaluate(() => window.__soulmoriOnline.confirmedTick);
    await spectator.locator('#raid-exit').click();
    await spectator.locator('.main-play').waitFor();
    await remaining.waitForFunction(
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
        { tick: tick + RAID_COMBAT_TPS, id: remainingId },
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

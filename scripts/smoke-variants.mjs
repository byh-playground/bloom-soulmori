// Run with node scripts/smoke-variants.mjs. Stage five repeats one attack,
// so every comparison exercises a new roll of the same move.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { join } from 'node:path';
import { startLocalRelay } from '../server/local.js';
import { createCombatRules, time } from '../src/raid/rules.js';
import { nextRoll } from '../src/raid/pattern-variants.js';
import { bossForTier } from '../src/raid/boss-roster.js';

const tier = 5;
const relay = await startLocalRelay({ port: 0 });
const health = relay.url + '/health';
const url = relay.url + '/?' + new URLSearchParams({ debug: 1, relay: health });
const errors = [];
let browser;
const deadline = setTimeout(() => {
    console.error('Variant smoke timed out');
    void browser?.close();
}, 60000);

async function prepare(look) {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(18000);
    page.on('pageerror', (e) => errors.push(e.stack || e.message));
    for (const icon of ['/favicon.ico', '/pwa/icon-192.png']) {
        await page.route(relay.url + icon, (route) =>
            route.fulfill({ path: join(import.meta.dirname, '../pwa/icon-192.png') }),
        );
    }
    await page.goto(health);
    await page.evaluate(
        async ({ tier, look }) => {
            const { createProgressSave } = await import('/src/progression/storage.js');
            const save = createProgressSave(() => 42);
            await save.load();
            await save.update((profile) => {
                profile.look = look;
                profile.clears.fill(1, 0, tier - 1);
            });
        },
        { tier, look },
    );
    await page.goto(url);
    await page.locator('.main-play').waitFor();
    return page;
}

async function enter(page) {
    await page.locator('.main-play').click();
    await page.waitForFunction(() => {
        const net = window.__soulmoriOnline;
        if (!net?.ready) return false;
        const cp = net.checkpoint();
        return cp.players.some((p) => p.id === net.playerId) && cp.boss.action;
    });
    assert.equal(await page.locator('.boss-header strong').innerText(), bossForTier(tier).name);
    return page.evaluate(() => window.__soulmoriOnline.playerId);
}

// A seal can cover multiple combat ticks. Compare only matching confirmed
// simTicks, never two live snapshots read at different wall-clock times.
async function record(page, lastCast) {
    return page.evaluate(
        async ({ tier, lastCast }) => {
            const { createCombatRules } = await import('/src/raid/rules.js');
            const { resolvePattern } = await import('/src/raid/pattern-variants.js');
            const patterns = createCombatRules(tier).bossPatterns;
            const net = window.__soulmoriOnline;
            const frames = [];
            const deadline = performance.now() + 22000;
            let boundary = -1;
            while (performance.now() < deadline) {
                await new Promise(requestAnimationFrame);
                if (!net.ready) throw Error('Relay disconnected during variant test');
                if (boundary === net.confirmedTick) continue;
                boundary = net.confirmedTick;
                const state = net.checkpoint();
                const { boss, simTick, players } = state;
                if (state.raid.status !== 'playing')
                    throw Error('Raid ended before the variant sequence completed');
                if (state.castSequence > lastCast) return frames;
                const action = boss.action;
                if (!action) continue;
                const { windupMs, activeMs, recoveryMs, radius, delayMs } = resolvePattern(
                    patterns[action.kind],
                    action.roll,
                );
                frames.push({
                    tick: simTick,
                    seed: boss.fields.patternSeed,
                    action,
                    history: boss.lastRoll,
                    pattern: { windupMs, activeMs, recoveryMs, radius, delayMs },
                    hp: boss.fields.hp,
                    party: players.map(({ id, unitId, participant }) => ({
                        id,
                        unitId,
                        deaths: participant.deaths,
                        hp: state.units.find((u) => u.id === unitId).fields.hp,
                    })),
                });
            }
            throw Error('Timed out waiting for cast ' + lastCast);
        },
        { tier, lastCast },
    );
}

function checkFrames(left, right, firstCast, lastCast, ids, restored) {
    const seed = restored.boss.fields.patternSeed;
    const expected = [];
    for (let i = 1; i <= lastCast; i++) expected[i] = nextRoll(seed, i, expected[i - 1]);
    assert.equal(
        restored.boss.lastRoll.LEAP,
        expected[restored.castSequence],
        'Invalid roll history at join',
    );
    if (restored.boss.action) assert.equal(restored.boss.action.roll, restored.boss.lastRoll.LEAP);
    const peers = new Map(right.map((frame) => [frame.tick, frame]));
    const common = left.filter((frame) => peers.has(frame.tick) && frame.party.length === 2);
    const casts = new Map();
    const hits = new Set();
    for (const frame of common) {
        const { tick, action, pattern, history, party } = frame;
        assert.deepEqual(
            frame,
            peers.get(tick),
            'Confirmed roll, clock or hit diverged at tick ' + tick,
        );
        assert.deepEqual(party.map((p) => p.id).sort(), ids);
        assert.equal(frame.seed, seed);
        assert.equal(action.kind, 'LEAP');
        assert.equal(history.LEAP, expected[action.id], 'Restored sequence diverged at ' + tick);
        const { id, roll, phase, clock } = action;
        assert.equal(history.LEAP, roll);
        assert.ok(Number.isFinite(roll) && roll >= 0 && roll <= 1);
        if (id > 1)
            assert.ok(
                Math.abs(roll - expected[id - 1]) >= 0.15 - Number.EPSILON,
                'Consecutive charges too similar',
            );
        if (!casts.has(id)) casts.set(id, { roll, pattern, starts: {} });
        const cast = casts.get(id);
        assert.equal(cast.roll, roll, 'Roll changed mid-cast');
        assert.deepEqual(pattern, cast.pattern, 'Pattern changed mid-cast');
        const duration = {
            WINDUP: pattern.windupMs,
            ACTIVE: pattern.activeMs,
            RECOVER: pattern.recoveryMs,
        }[phase];
        assert.ok(clock > 0 && clock <= time.start(duration));
        const start = tick - Math.round(time.elapsedMs(clock, duration) / time.stepMs);
        cast.starts[phase] ??= start;
        assert.equal(start, cast.starts[phase], 'Phase clock drift at ' + tick);
        if (action.hitIds.some((unitId) => party.some((p) => p.unitId === unitId))) hits.add(id);
    }
    const samples = [];
    for (let id = firstCast; id <= lastCast; id++) {
        const cast = casts.get(id);
        assert.ok(cast, 'No common samples for cast ' + id);
        const { roll, pattern, starts } = cast;
        assert.equal(starts.ACTIVE - starts.WINDUP, time.ceilTicks(pattern.windupMs));
        assert.equal(starts.RECOVER - starts.ACTIVE, time.ceilTicks(pattern.activeMs));
        samples.push({ id, roll, ...pattern });
    }
    assert.ok(new Set(samples.map((s) => s.roll)).size >= 4, 'Insufficient distinct charge rolls');
    const ordered = [...samples].sort((a, b) => a.roll - b.roll);
    const ranges = createCombatRules(tier).bossPatterns.LEAP;
    for (const key of ['windupMs', 'activeMs', 'radius', 'delayMs']) {
        const { min, max } = ranges[key];
        for (const sample of samples) {
            const value = min + (max - min) * sample.roll;
            assert.equal(
                sample[key],
                key === 'radius' ? value : Math.round(value),
                key + ' must follow the continuous roll',
            );
        }
        // Nearby rolls may round to the same millisecond.
        for (let i = 1; i < ordered.length; i++)
            assert.ok(
                ordered[i - 1][key] <= ordered[i][key],
                key + ' decreased as the roll increased',
            );
        assert.ok(ordered[0][key] < ordered.at(-1)[key], key + ' never varied');
    }
    assert.ok(hits.size > 0, 'No shared player hits');
    console.log('Common confirmed frames', common.length, 'player hits on casts', [...hits]);
    console.table(samples);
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
    const [a, b] = await Promise.all([prepare('feather'), prepare('bunny')]);
    let restored, roomSeed;
    b.on('websocket', (socket) =>
        socket.on('framereceived', ({ payload }) => {
            if (typeof payload !== 'string' || !payload.startsWith('{')) return;
            const message = JSON.parse(payload);
            if (message.type === 'start' && message.snapshot) {
                restored = JSON.parse(message.snapshot);
                roomSeed = message.seed;
            }
        }),
    );
    const first = await enter(a);
    const before = await a.evaluate(() => window.__soulmoriOnline.checkpoint());
    assert.equal(before.players.length, 1);
    const second = await enter(b);
    assert.notEqual(first, second);
    assert.ok(restored?.simTick >= before.simTick, 'Late client needs a running raid snapshot');
    assert.equal(restored.players.length, 1);
    assert.ok(Number.isInteger(roomSeed));
    assert.equal(before.boss.fields.patternSeed, roomSeed);
    assert.equal(restored.boss.fields.patternSeed, roomSeed);
    assert.ok(Number.isFinite(restored.boss.lastRoll.LEAP));
    const joined = await b.evaluate(() => window.__soulmoriOnline.checkpoint());
    assert.equal(joined.boss.fields.patternSeed, roomSeed);
    console.log(
        'Chrome',
        browser.version(),
        'room seed',
        roomSeed,
        'late join',
        restored.simTick,
        restored.boss.lastRoll.LEAP,
    );
    // Skip the partial cast observed at admission and compare five full charges.
    const firstCast = joined.castSequence + 1;
    const lastCast = firstCast + 4;
    const [left, right] = await Promise.all([a, b].map((page) => record(page, lastCast)));
    checkFrames(left, right, firstCast, lastCast, [first, second].sort(), restored);
    assert.deepEqual(errors, []);
} finally {
    clearTimeout(deadline);
    await browser?.close();
    await relay.close();
}

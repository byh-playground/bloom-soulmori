// Run with node scripts/smoke-variants.mjs. The twins alternate charges and
// two-shot volleys, maintaining independent roll histories for the two moves.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { join } from 'node:path';
import { startLocalRelay } from '../server/local.js';
import { time, RaidCombatRules } from '../src/raid/simulation/rules.js';
import { CastVariation } from '../src/raid/simulation/pattern-variants.js';
import { BossRoster } from '../src/raid/boss-roster.js';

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
            const { ProgressionProfile, DEFINITIONS } = await import('/src/progression/model.js');
            const save = createProgressSave(() => 724);
            await save.load();
            await save.update((profile) => {
                const owner = new ProgressionProfile(profile);
                owner.selectLook(look);
                profile.clears.fill(1, 0, tier - 1);
                // A starter can die on every charge and be absent when each
                // volley locks on. Use normal defensive drops from tier four.
                for (let i = 0; i < 14; i++)
                    owner.settleRun(owner.beginRun(tier - 1).id, 'cleared');
                const defense = (item) =>
                    (item.stats.hp?.current ?? 0) +
                    (item.stats.armor?.current ?? 0) +
                    (item.stats.shield?.current ?? 0);
                for (const slot of ['head', 'armor', 'boots']) {
                    const [best] = profile.items
                        .filter((item) => DEFINITIONS[item.defId].slot === slot)
                        .sort((a, b) => defense(b) - defense(a));
                    owner.equipItem(best.id);
                }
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
    try {
        await page.waitForFunction(() => {
            const net = window.__soulmoriOnline;
            if (!net?.ready) return false;
            const cp = net.checkpoint();
            return cp.players.some((p) => p.id === net.playerId) && cp.boss.action;
        });
    } catch (error) {
        console.error(errors, await page.locator('body').innerText());
        throw error;
    }
    assert.equal(
        await page.locator('.boss-header strong').innerText(),
        BossRoster.forTier(tier).name,
    );
    return page.evaluate(() => window.__soulmoriOnline.playerId);
}

// A seal can cover multiple combat ticks. Compare only matching confirmed
// simTicks, never two live snapshots read at different wall-clock times.
async function record(page, lastCast) {
    return page.evaluate(
        async ({ tier, lastCast }) => {
            const { RaidCombatRules } = await import('/src/raid/simulation/rules.js');
            const { CastVariation } = await import('/src/raid/simulation/pattern-variants.js');
            const { VolleyPattern } = await import('/src/raid/simulation/volley.js');
            const { Vector3 } = await import('/src/vendor/three/three.module.js');
            const vector = (v) => v && new Vector3().fromArray(v);
            const combat = RaidCombatRules.createCombatRules(tier);
            const net = window.__soulmoriOnline;
            const { RaidCheckpointCodec } = await import('/src/raid/checkpoint.js');
            const codec = new RaidCheckpointCodec(net.predictedCheckpoint);
            let checkedVolley = false;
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
                if (state.castSequence > lastCast) {
                    if (!checkedVolley) {
                        const samples = frames.filter(
                            (f, i) => !i || f.action.id !== frames[i - 1].action.id,
                        );
                        throw Error(
                            'No two-target volley in rollback snapshots: ' +
                                JSON.stringify(
                                    samples.map((f) => [
                                        f.action.id,
                                        f.action.secondaryPoint,
                                        f.party.map((p) => p.hp),
                                    ]),
                                ),
                        );
                    }
                    return frames;
                }
                const action = boss.action;
                if (!action) continue;
                // Round-trip an in-flight volley through the real rollback codec
                // without changing the live world or interfering with the socket.
                if (!checkedVolley && action.kind === 'BOLT' && action.phase === 'ACTIVE') {
                    const current = net.predictedCheckpoint().boss;
                    if (
                        current.action?.kind === 'BOLT' &&
                        current.action.phase === 'ACTIVE' &&
                        current.action.secondaryPoint
                    ) {
                        const replay = codec.load(codec.save()).boss;
                        if (
                            JSON.stringify([replay.action, replay.lastRoll]) !==
                            JSON.stringify([current.action, current.lastRoll])
                        )
                            throw Error('Rollback lost volley targets, clocks or roll history');
                        checkedVolley = true;
                    }
                }
                const pattern = CastVariation.resolvePattern(
                    combat.bossPatterns[action.kind],
                    action.roll,
                );
                const { windupMs, activeMs, recoveryMs, radius, delayMs } = pattern;
                const shots =
                    action.kind === 'BOLT'
                        ? VolleyPattern.createVolley(
                              'twins',
                              {
                                  pattern,
                                  yaw: action.yaw,
                                  origin: vector(action.origin),
                                  point: vector(action.point),
                                  secondaryPoint: vector(action.secondaryPoint),
                              },
                              combat.arenaEdge,
                          ).map((shot) => ({
                              launch: shot.launch,
                              impact: shot.impact,
                              target: shot.point.toArray(),
                          }))
                        : null;
                frames.push({
                    tick: simTick,
                    seed: boss.fields.patternSeed,
                    action,
                    shots,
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

function verifyTargets(action) {
    assert.ok(!('bolt' in action), 'A visual projectile leaked into a checkpoint');
    // With just one living target, the other boar fires at its flank.
    if (action.secondaryPoint == null) return;
    assert.equal(action.secondaryPoint?.length, 3);
    assert.ok(action.secondaryPoint.every(Number.isFinite));
}

function checkFrames(left, right, firstCast, lastCast, ids, restored) {
    const seed = restored.boss.fields.patternSeed;
    const expected = [{}];
    const kindAt = (i) => (i % 2 ? 'LEAP' : 'BOLT');
    for (let i = 1; i <= lastCast; i++) {
        const kind = kindAt(i);
        const previous = expected[i - 1];
        expected.push({ ...previous, [kind]: CastVariation.nextRoll(seed, i, previous[kind]) });
    }
    assert.deepEqual(
        restored.boss.lastRoll,
        expected[restored.castSequence],
        'Invalid roll history at join',
    );
    const restoredAction = restored.boss.action;
    if (restoredAction) {
        assert.equal(restoredAction.roll, restored.boss.lastRoll[restoredAction.kind]);
        if (restoredAction.kind === 'BOLT') verifyTargets(restoredAction);
    }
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
        const { id, kind, roll, phase, clock } = action;
        assert.equal(kind, kindAt(id));
        assert.deepEqual(history, expected[id], 'Restored sequence diverged at ' + tick);
        assert.equal(history[kind], roll);
        assert.ok(Number.isFinite(roll) && roll >= 0 && roll <= 1);
        const previous = expected[id - 1][kind];
        if (previous !== undefined)
            assert.ok(
                Math.abs(roll - previous) >= 0.15 - Number.EPSILON,
                'Same-kind rolls too similar',
            );
        if (!casts.has(id))
            casts.set(id, {
                kind,
                roll,
                pattern,
                starts: {},
                target: action.point,
                secondary: action.secondaryPoint,
            });
        const cast = casts.get(id);
        if (kind === 'BOLT') {
            verifyTargets(action);
            assert.deepEqual(
                frame.shots.map((s) => [s.launch, s.impact]),
                [
                    [0, 0.68],
                    [0.32, 1],
                ],
            );
            assert.deepEqual(frame.shots[0].target, action.point);
            if (action.secondaryPoint)
                assert.deepEqual(frame.shots[1].target, action.secondaryPoint);
            assert.deepEqual(action.point, cast.target);
            assert.deepEqual(action.secondaryPoint, cast.secondary, 'Late target drift');
            if (restoredAction?.id === id)
                assert.deepEqual(action.secondaryPoint, restoredAction.secondaryPoint);
        }
        assert.equal(cast.roll, roll, 'Roll changed mid-cast');
        assert.deepEqual(pattern, cast.pattern, 'Pattern changed mid-cast');
        const duration = {
            WINDUP: pattern.windupMs,
            ACTIVE: pattern.activeMs,
            RECOVER: pattern.recoveryMs,
        }[phase];
        assert.ok(clock > 0 && clock <= time.start(duration));
        const start = tick - Math.round(time.elapsedMs(clock, duration) / time.stepMs);
        if (kind === 'BOLT') {
            const fraction =
                phase === 'RECOVER'
                    ? 1
                    : phase === 'WINDUP'
                      ? 0
                      : time.elapsedMs(clock, duration) / duration;
            const impacts = frame.shots.filter((shot) => shot.impact <= fraction).length;
            if (!impacts) assert.equal(action.hitIds.length, 0, 'Volley hit before first impact');
            assert.equal(action.landed, impacts === 2, 'Incorrect final volley impact tick');
            // A relay seal may skip the exact landing frame. New hits must
            // still appear on the first common sample crossing an impact.
            if (cast.impacts === impacts)
                assert.deepEqual(action.hitIds, cast.hitIds, 'Hit between scheduled landings');
            cast.impacts = impacts;
            cast.hitIds = action.hitIds;
        }
        cast.starts[phase] ??= start;
        assert.equal(start, cast.starts[phase], 'Phase clock drift at ' + tick);
        if (action.hitIds.some((unitId) => party.some((p) => p.unitId === unitId))) hits.add(id);
    }
    const samples = [];
    for (let id = firstCast; id <= lastCast; id++) {
        const cast = casts.get(id);
        assert.ok(cast, 'No common samples for cast ' + id);
        const { kind, roll, pattern, starts } = cast;
        assert.equal(starts.ACTIVE - starts.WINDUP, time.ceilTicks(pattern.windupMs));
        assert.equal(starts.RECOVER - starts.ACTIVE, time.ceilTicks(pattern.activeMs));
        samples.push({ id, kind, roll, ...pattern });
    }
    assert.ok(new Set(samples.map((s) => s.roll)).size >= 4, 'Insufficient distinct rolls');
    for (const kind of ['LEAP', 'BOLT']) {
        const ordered = samples.filter((s) => s.kind === kind).sort((a, b) => a.roll - b.roll);
        assert.ok(ordered.length >= 2);
        const ranges = RaidCombatRules.createCombatRules(tier).bossPatterns[kind];
        for (const key of ['windupMs', 'activeMs', 'radius', 'delayMs']) {
            if (!ranges[key]) continue;
            const { min, max } = ranges[key];
            for (const sample of ordered) {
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
            if (min !== max)
                assert.ok(ordered[0][key] < ordered.at(-1)[key], key + ' never varied');
        }
    }
    assert.ok(
        [...hits].some((id) => kindAt(id) === 'BOLT'),
        'No shared volley hits',
    );
    const paired = [...casts].filter(([, cast]) => cast.secondary).map(([id]) => id);
    assert.ok(paired.length, 'No separate twin target observed');
    console.log('Two-target volleys', paired);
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
    await a.waitForFunction(() => {
        const action = window.__soulmoriOnline.checkpoint().boss.action;
        return action?.kind === 'BOLT' && action.phase === 'WINDUP';
    });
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
    assert.ok(Number.isFinite(restored.boss.lastRoll.BOLT));
    const joined = await b.evaluate(() => window.__soulmoriOnline.checkpoint());
    assert.equal(joined.boss.fields.patternSeed, roomSeed);
    console.log(
        'Chrome',
        browser.version(),
        'room seed',
        roomSeed,
        'late join',
        restored.simTick,
        restored.boss.lastRoll,
        restored.boss.action?.kind,
        restored.boss.action?.secondaryPoint,
    );
    // Skip the partial cast observed at admission and compare five complete attacks.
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

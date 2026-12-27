import assert from 'node:assert/strict';
import test from 'node:test';
import { Vector3 } from '../src/vendor/three/three.module.js';
import { BASE } from '../src/progression/model.js';
import { BossRoster } from '../src/raid/boss-roster.js';
import { ExpeditionContact, ExpeditionTactics } from '../src/raid/simulation/expedition.js';
import { time, RaidCombatRules } from '../src/raid/simulation/rules.js';
import { CastVariation } from '../src/raid/simulation/pattern-variants.js';

// The previous combat balance remains the midpoint of every attack's range.
function midpointRules(tier = 1) {
    const rules = RaidCombatRules.createCombatRules(tier);
    const bossPatterns = Object.fromEntries(
        Object.entries(rules.bossPatterns).map(([kind, range]) => [
            kind,
            CastVariation.resolvePattern(range, 0.5),
        ]),
    );
    return { ...rules, bossPatterns };
}

test('tier one retains its original attacks across encounter changes', () => {
    const first = midpointRules();
    for (let tier = 2; tier <= 6; tier++) midpointRules(tier);
    assert.deepEqual(first, midpointRules(1));
    const { SLAM, SWEEP, SPIN, LEAP, BOLT } = first.bossPatterns;
    assert.deepEqual(
        [SLAM, SWEEP, SPIN, LEAP, BOLT].map((p) => [
            p.windupMs,
            p.activeMs,
            p.recoveryMs,
            p.radius,
            p.damage,
        ]),
        [
            [310, 90, 220, 6.5, 80],
            [360, 420, 240, 12, 80],
            [380, 1100, 280, 13, 80],
            [350, 460, 260, 9.5, 80],
            [650, 550, 260, 12, 80],
        ],
    );
});

test('all raids retain existing damage but give no more time or space than the bear', () => {
    const damage = [
        [80, 80, 80, 80, 80],
        [56, 62, 80, 78, 80],
        [62, 80, 56, 70, 54],
        [80, 62, 80, 72, 58],
        [56, 62, 80, 68, 80],
        [65, 62, 56, 72, 58],
    ];
    const bear = midpointRules(1).bossPatterns;
    for (const [i, expected] of damage.entries()) {
        const patterns = midpointRules(i + 1).bossPatterns;
        const kinds = ['SLAM', 'SWEEP', 'SPIN', 'LEAP', 'BOLT'];
        assert.deepEqual(
            kinds.map((kind) => patterns[kind].damage),
            expected,
        );
        for (const kind of kinds) {
            const p = patterns[kind];
            assert.ok(p.radius >= bear[kind].radius);
            assert.ok(p.windupMs <= bear[kind].windupMs);
            assert.ok(p.activeMs <= bear[kind].activeMs);
            assert.ok(p.recoveryMs <= bear[kind].recoveryMs);
        }
    }
});

test('aimed attacks cycle by stable body ID, skipping dead or protected players', () => {
    const players = [
        { id: 4, hp: 80 },
        { id: 2, hp: 0 },
        { id: 0, hp: 20 },
        { id: 3, hp: 80, impactProtection: 2 },
    ];
    assert.equal(ExpeditionTactics.raidTarget(players, 0).id, 0);
    assert.equal(ExpeditionTactics.raidTarget(players, 1).id, 4);
    assert.equal(ExpeditionTactics.raidTarget(players, 5).id, 0);
    assert.equal(ExpeditionTactics.raidTarget([...players].reverse(), 1).id, 4);
    assert.equal(ExpeditionTactics.raidTarget([{ id: 2, hp: 0 }], 0), null);
});

test('a boar at the edge can reach a body along the same wall', () => {
    const {
        bossEdge,
        arenaEdge,
        leapReach,
        bossPatterns: { LEAP },
    } = midpointRules(5);
    const start = new Vector3(-0.2, 0, bossEdge);
    const target = new Vector3(-12, 0, arenaEdge);
    const direction = target.clone().sub(start);
    const distance = direction.length();
    const end = ExpeditionContact.chargeEnd(
        start,
        direction.normalize(),
        bossEdge,
        leapReach,
        distance,
        LEAP.radius,
    );
    assert.ok(end.x < target.x);
    assert.equal(end.z, bossEdge);
    assert.ok(ExpeditionContact.chargeTouches(target, start, end, LEAP, 0, 1));
});

test('a charge sweeps the marked lane and leaves the ground behind it safe', () => {
    const p = midpointRules(2).bossPatterns.LEAP;
    const start = { x: 0, z: 0 },
        end = { x: 0, z: 22 };
    const hit = (x, z) => ExpeditionContact.chargeTouches({ x, z }, start, end, p, 0.4, 0.6);
    assert.equal(hit(p.radius, 11), true);
    assert.equal(hit(p.radius + 0.01, 11), false);
    assert.equal(hit(0, 0), false);
    assert.equal(hit(0, 22), false);
    assert.equal(hit(0, 8.8 - p.depth), true);
});

test('the final encounter reuses the bell wave and wyvern dive and lightning timings', () => {
    const toad = midpointRules(3).bossPatterns;
    const wyvern = midpointRules(4).bossPatterns;
    const storm = midpointRules(6).bossPatterns;
    for (const { SPIN } of [toad, storm]) {
        assert.deepEqual(
            [SPIN.windupMs, SPIN.activeMs, SPIN.radius, SPIN.turns],
            [380, 1100, 24, 1],
        );
    }
    for (const kind of ['LEAP', 'BOLT']) {
        for (const field of ['windupMs', 'activeMs', 'recoveryMs', 'radius'])
            assert.equal(storm[kind][field], wyvern[kind][field]);
    }
});

test('new encounter rotations use telegraphed patterns with unscaled base damage', () => {
    for (let tier = 2; tier <= 6; tier++) {
        const { form } = BossRoster.forTier(tier);
        const { bossPatterns } = midpointRules(tier);
        for (const close of [false, true]) {
            for (const enraged of [false, true]) {
                for (let i = 0; i < 6; i++) {
                    const p =
                        bossPatterns[ExpeditionTactics.expeditionPattern(form, i, close, enraged)];
                    assert.ok(p.name && p.radius > 0);
                    assert.ok(p.windupMs >= 310);
                    assert.ok(time.start(p.activeMs) > 0 && time.start(p.recoveryMs) > 0);
                    assert.ok(p.damage > 0 && p.damage <= BASE.bossDamage);
                }
            }
        }
    }
});

test('twin charge paths cross the center at different times', () => {
    const p = midpointRules(5).bossPatterns.LEAP;
    assert.equal(ExpeditionContact.chargeProgress(p, 0.25, true), 0);
    assert.equal(ExpeditionContact.chargeProgress(p, 0.75), 1);
    assert.ok(
        ExpeditionContact.chargeProgress(p, 0.5) - ExpeditionContact.chargeProgress(p, 0.5, true) >
            0.3,
    );
    assert.equal(ExpeditionContact.chargeProgress(p, 1, true), 1);
});

test('a bell wave only hits the moving rim, including the gap between ticks', () => {
    assert.equal(ExpeditionContact.waveTouches(1, 0.45, 0.5, 20), false);
    assert.equal(ExpeditionContact.waveTouches(9.5, 0.45, 0.5, 20), true);
    assert.equal(ExpeditionContact.waveTouches(11, 0.45, 0.5, 20), false);
});

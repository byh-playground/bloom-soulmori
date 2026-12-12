import assert from 'node:assert/strict';
import test from 'node:test';
import { BASE } from '../src/progression/model.js';
import { bossForTier } from '../src/raid/boss-roster.js';
import { chargeProgress, expeditionPattern, waveTouches } from '../src/raid/expedition.js';
import { createCombatRules, time } from '../src/raid/rules.js';

test('tier one retains its original attacks across encounter changes', () => {
    const first = createCombatRules();
    for (let tier = 2; tier <= 6; tier++) createCombatRules(tier);
    assert.deepEqual(first, createCombatRules(1));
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

test('both boar encounters allow a sidestep and a full dash cooldown after the charge', () => {
    for (const tier of [2, 5]) {
        const {
            leapReach,
            bossPatterns: { LEAP },
        } = createCombatRules(tier);
        assert.deepEqual(
            [leapReach, LEAP.radius, LEAP.windupMs, LEAP.activeMs - LEAP.delayMs, LEAP.recoveryMs],
            [22, 3, 900, 620, 1200],
        );
        assert.ok((BASE.move * LEAP.windupMs) / 1000 > LEAP.radius);
        assert.ok(LEAP.recoveryMs >= BASE.dashCooldown);
    }
});

test('the final encounter reuses the bell wave and wyvern dive and lightning timings', () => {
    const toad = createCombatRules(3).bossPatterns;
    const wyvern = createCombatRules(4).bossPatterns;
    const storm = createCombatRules(6).bossPatterns;
    for (const { SPIN } of [toad, storm]) {
        assert.deepEqual(
            [SPIN.windupMs, SPIN.activeMs, SPIN.radius, SPIN.turns],
            [900, 1450, 20, 1],
        );
    }
    for (const kind of ['LEAP', 'BOLT']) {
        for (const field of ['windupMs', 'activeMs', 'recoveryMs', 'radius'])
            assert.equal(storm[kind][field], wyvern[kind][field]);
    }
});

test('new encounter rotations use telegraphed patterns with unscaled base damage', () => {
    for (let tier = 2; tier <= 6; tier++) {
        const { form } = bossForTier(tier);
        const { bossPatterns } = createCombatRules(tier);
        for (const close of [false, true]) {
            for (const enraged of [false, true]) {
                for (let i = 0; i < 6; i++) {
                    const p = bossPatterns[expeditionPattern(form, i, close, enraged)];
                    assert.ok(p.name && p.radius > 0);
                    assert.ok(p.windupMs >= 600);
                    assert.ok(time.start(p.activeMs) > 0 && time.start(p.recoveryMs) > 0);
                    assert.ok(p.damage > 0 && p.damage <= BASE.bossDamage);
                }
            }
        }
    }
});

test('twin charge paths cross the center at different times', () => {
    const p = createCombatRules(5).bossPatterns.LEAP;
    assert.equal(chargeProgress(p, 0.3, true), 0);
    assert.equal(chargeProgress(p, 0.7), 1);
    assert.ok(chargeProgress(p, 0.5) - chargeProgress(p, 0.5, true) > 0.5);
    assert.equal(chargeProgress(p, 1, true), 1);
});

test('a bell wave only hits the moving rim, including the gap between ticks', () => {
    assert.equal(waveTouches(1, 0.45, 0.5, 20), false);
    assert.equal(waveTouches(9.5, 0.45, 0.5, 20), true);
    assert.equal(waveTouches(11, 0.45, 0.5, 20), false);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { time, RaidCombatRules } from '../src/raid/simulation/rules.js';
import { CastVariation } from '../src/raid/simulation/pattern-variants.js';
import { ExpeditionContact } from '../src/raid/simulation/expedition.js';

test('shared seed yields continuous per-move rolls with no near repeats after restore', () => {
    for (const seed of [0, 1, 1209, 0xffffffff]) {
        const history = {};
        const samples = new Set();
        for (let id = 1; id <= 360; id++) {
            const kind = ['LEAP', 'SLAM', 'LEAP', 'BOLT', 'SWEEP', 'SPIN'][id % 6];
            const prior = history[kind];
            const roll = CastVariation.nextRoll(seed, id, prior);
            assert.ok(roll >= 0 && roll <= 1);
            if (prior != null) assert.ok(Math.abs(roll - prior) >= 0.15 - 1e-10);
            const restored = JSON.parse(JSON.stringify(history));
            assert.equal(roll, CastVariation.nextRoll(seed, id, restored[kind]));
            history[kind] = roll;
            samples.add(roll);
        }
        assert.ok(samples.size > 350);
        assert.ok(Math.min(...samples) < 0.03 && Math.max(...samples) > 0.97);
    }
});

test('every pattern links range and timing using one roll, retaining damage and recovery', () => {
    for (let tier = 1; tier <= 6; tier++) {
        for (const base of Object.values(RaidCombatRules.createCombatRules(tier).bossPatterns)) {
            const fields = ['radius', 'windupMs', 'activeMs'];
            if (base.delayMs) fields.push('delayMs');
            const durations = new Set();
            for (let step = 0; step <= 100; step++) {
                const roll = step / 100;
                const p = CastVariation.resolvePattern(base, roll);
                for (const k of fields) {
                    const { min, max } = base[k];
                    const expected = (1 - roll) * min + roll * max;
                    assert.ok(p[k] >= min && p[k] <= max);
                    assert.ok(Math.abs(p[k] - expected) < (k === 'radius' ? 1e-9 : 0.50001));
                }
                for (const k of ['damage', 'recoveryMs', 'turns', 'knockback', 'lift'])
                    assert.equal(p[k], base[k]);
                assert.ok((p.delayMs ?? 0) < p.activeMs);
                durations.add(time.ceilTicks(p.windupMs));
            }
            assert.ok(durations.size >= 4);
            assert.ok(base.radius.max > base.radius.min && base.activeMs.max > base.activeMs.min);
        }
    }
});

test('intermediate rolls change the hit boundary, including both twin lanes', () => {
    const p = RaidCombatRules.createCombatRules(5).bossPatterns.LEAP;
    const contact = (roll) =>
        ExpeditionContact.chargeTouches(
            { x: 10, z: 11 },
            { x: 0, z: 0 },
            { x: 0, z: 22 },
            CastVariation.resolvePattern(p, roll),
            0.4,
            0.6,
        );
    assert.equal(contact(0.62), false);
    assert.equal(contact(0.64), true);
    const cast = CastVariation.resolvePattern(p, 0.35);
    assert.equal(cast.windupMs, 329);
    assert.equal(cast.delayMs, 113);
    assert.equal(cast.activeMs, 432);
    assert.throws(() => CastVariation.resolvePattern(p, 1.1));
});

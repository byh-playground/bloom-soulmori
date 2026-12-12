import assert from 'node:assert/strict';
import test from 'node:test';
import { createCombatRules, time } from '../src/raid/rules.js';
import { createPatternVariants, nextVariant } from '../src/raid/pattern-variants.js';
import { chargeProgress, chargeTouches } from '../src/raid/expedition.js';

test('each attack draws all three forms without consecutive repeats, even at bag boundaries', () => {
    for (const seed of [0, 1, 1209, 0xffffffff]) {
        const history = {};
        const draws = {};
        for (let id = 1; id <= 180; id++) {
            const kind = ['LEAP', 'SLAM', 'LEAP', 'BOLT', 'SWEEP', 'SPIN'][id % 6];
            const before = history[kind];
            const choice = nextVariant(seed, id, before);
            assert.notEqual(choice.last, before?.last);
            assert.deepEqual(choice, nextVariant(seed, id, structuredClone(before)));
            history[kind] = choice;
            const group = (draws[kind] ??= []);
            group.push(choice.last);
            if (group.length === 3) {
                assert.deepEqual(group.sort(), ['normal', 'quick', 'wide']);
                group.length = 0;
            }
        }
    }
});

test('all tiers vary both the real windup and the hit area without changing damage or recovery', () => {
    for (let tier = 1; tier <= 6; tier++) {
        const combat = createCombatRules(tier);
        const patterns = createPatternVariants(combat);
        for (const [kind, base] of Object.entries(combat.bossPatterns)) {
            const [quick, normal, wide] = ['quick', 'normal', 'wide'].map((variant) =>
                patterns.get({ kind, variant }),
            );
            assert.deepEqual(normal, base);
            for (const p of [quick, wide]) {
                for (const key of ['damage', 'recoveryMs', 'turns', 'knockback', 'lift'])
                    assert.equal(p[key], base[key]);
            }
            assert.ok(quick.radius < base.radius && base.radius < wide.radius);
            for (const key of ['windupMs', 'activeMs']) {
                const [fastTicks, baseTicks, slowTicks] = [quick, base, wide].map((p) =>
                    time.ceilTicks(p[key]),
                );
                assert.ok(
                    fastTicks <= baseTicks && baseTicks <= slowTicks && fastTicks < slowTicks,
                );
            }
            if (base.wave)
                assert.ok(
                    quick.radius / quick.activeMs > normal.radius / normal.activeMs &&
                        normal.radius / normal.activeMs > wide.radius / wide.activeMs,
                );
        }
    }
});

test('the same position can be safe for a quick charge and inside the wide charge', () => {
    const patterns = createPatternVariants(createCombatRules(5));
    const start = { x: 0, z: 0 },
        end = { x: 0, z: 22 },
        position = { x: 10, z: 11 };
    for (const variant of ['quick', 'normal', 'wide']) {
        const p = patterns.get({ kind: 'LEAP', variant });
        assert.equal(chargeTouches(position, start, end, p, 0.4, 0.6), variant === 'wide');
        assert.ok(p.delayMs > 0 && p.delayMs < p.activeMs);
        assert.equal(chargeProgress(p, 0, true), 0);
        assert.equal(chargeProgress(p, 1, true), 1);
    }
});

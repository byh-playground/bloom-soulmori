import assert from 'node:assert/strict';
import test from 'node:test';
import { Vector3 } from '../src/vendor/three/three.module.js';
import { RaidCombatRules } from '../src/raid/simulation/rules.js';
import { BossRoster } from '../src/raid/boss-roster.js';
import { CastVariation } from '../src/raid/simulation/pattern-variants.js';
import { ExpeditionTactics, ExpeditionContact } from '../src/raid/simulation/expedition.js';
import { VolleyPattern } from '../src/raid/simulation/volley.js';

function cast(tier, roll = 0.5, point = new Vector3(0, 0, 4), secondaryPoint = null) {
    const rules = RaidCombatRules.createCombatRules(tier);
    const action = {
        id: 7,
        phase: 'WINDUP',
        origin: new Vector3(0, 0, -8),
        point,
        secondaryPoint,
        yaw: 0,
        pattern: CastVariation.resolvePattern(rules.bossPatterns.BOLT, roll),
    };
    action.volley = VolleyPattern.createVolley(
        BossRoster.forTier(tier).form,
        action,
        rules.arenaEdge,
    );
    return action;
}

test('all expedition rotations include an aimed attack; charges have a ranged follow-up', () => {
    for (let tier = 2; tier <= 6; tier++)
        for (const close of [true, false])
            for (const enraged of [true, false]) {
                const form = BossRoster.forTier(tier).form;
                const sequence = Array.from({ length: 8 }, (_, i) =>
                    ExpeditionTactics.expeditionPattern(form, i, close, enraged),
                );
                assert.ok(sequence.slice(0, 4).includes('BOLT'));
                if (tier === 2 || tier === 5)
                    assert.deepEqual(sequence.slice(0, 2), ['LEAP', 'BOLT']);
            }
});

test('every ranged cast keeps a locked full-radius impact and finishes on the final flight tick', () => {
    for (let tier = 1; tier <= 6; tier++) {
        let previous;
        for (const roll of [0, 0.28, 0.57, 1]) {
            const { point, pattern, volley } = cast(tier, roll);
            assert.equal(volley.length, [1, 2, 3, 3, 2, 5][tier - 1]);
            assert.ok(volley.some((s) => s.point.equals(point) && s.radius === pattern.radius));
            assert.equal(Math.max(...volley.map((s) => s.impact)), 1);
            for (const [i, s] of volley.entries()) {
                assert.ok(0 <= s.launch && s.launch < s.impact && s.impact <= 1);
                assert.ok(s.radius > 0);
                if (previous) assert.ok(s.radius > previous[i].radius);
            }
            previous = volley;
        }
    }
});

test('boar rock bounces from first landing; soul AI drops expired danger and respects the second', () => {
    const a = cast(2);
    const [first, last] = a.volley;
    assert.ok(first.point.equals(last.start));
    assert.equal(last.launch, first.impact);
    assert.equal(VolleyPattern.volleyHazard(a, first.point, 100).center, first.point);
    a.phase = 'ACTIVE';
    const remaining = a.pattern.activeMs * 0.25;
    const hazard = VolleyPattern.volleyHazard(a, first.point, remaining);
    assert.equal(hazard.center, last.point);
    assert.equal(hazard.until, remaining);
    assert.equal(VolleyPattern.volleyHazard(a, first.point, 0), null);
    const edge = cast(2, 1, new Vector3(0, 0, 19.8));
    assert.ok(edge.volley[1].point.z < edge.point.z);
});

test('both twin throw origins and the secondary player are fixed for the cast', () => {
    const second = new Vector3(9, 0, 12);
    const duo = cast(5, 0.5, new Vector3(0, 0, 10), second);
    const [a, b] = duo.volley;
    assert.ok(b.start.equals(ExpeditionContact.twinPoint(a.start)));
    assert.ok(b.point.equals(second));
    assert.ok(b.impact > a.impact);
    const solo = cast(5);
    assert.notDeepEqual(solo.volley[1].point, solo.point);
});

test('splash, lightning path and cross have distinct escape directions', () => {
    const [center, left, right] = cast(3).volley;
    assert.ok(left.point.x < center.point.x && center.point.x < right.point.x);
    assert.equal(left.impact, right.impact);
    const line = cast(4).volley;
    assert.ok(line[0].point.z < line[1].point.z && line[1].point.z < line[2].point.z);
    assert.ok(line[0].impact < line[1].impact && line[1].impact < line[2].impact);
    const [first, ...cross] = cast(6).volley;
    for (const arm of cross) {
        const delta = arm.point.clone().sub(first.point);
        assert.ok(Math.abs(Math.abs(delta.x) - Math.abs(delta.z)) < 1e-8);
        assert.ok(first.impact < arm.impact);
    }
});

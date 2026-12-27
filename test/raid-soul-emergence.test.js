import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from '../src/vendor/three/three.module.js';
import { SoulHazard } from '../src/raid/simulation/soul-hazard.js';
import { SoulLanding } from '../src/raid/simulation/soul-landing.js';
import { RaidArcher } from '../src/raid/archer-state.js';
import { RaidParticipant } from '../src/raid/simulation/participant.js';
import { RaidCombatRules, time, SOUL_AI } from '../src/raid/simulation/rules.js';

const clamp = (x, min, max) => Math.max(min, Math.min(max, x));
const planarDistance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const clampArena = (p) => p.set(clamp(p.x, -20, 20), p.y, clamp(p.z, -20, 20));
const makeSoul = (id) =>
    new RaidArcher(THREE, {
        id,
        isPlayer: false,
        isUserSoul: true,
        hp: 10,
        styleIdx: 0,
        parts: { root: new THREE.Group(), rig: new THREE.Group() },
        participant: new RaidParticipant({ soulRange: 15, soulRate: 1, soulDurationMs: 2000 }),
        dash: { charges: 2 },
    });

test('soul hazard reads live boss action and landing scratch stays per raid', () => {
    const boss = { root: new THREE.Group(), hp: 100, action: null };
    const hazard = new SoulHazard({ boss, charge: false, wave: false, planarDistance });
    const currentSoulHazard = hazard.currentSoulHazard.bind(hazard);
    assert.equal(currentSoulHazard(new THREE.Vector3()), null);
    boss.action = {
        id: 8,
        kind: 'SLAM',
        phase: 'WINDUP',
        clock: time.start(300),
        pattern: { radius: 5, activeMs: 100 },
        point: new THREE.Vector3(3, 0, 0),
    };
    assert.equal(
        currentSoulHazard(new THREE.Vector3()).until,
        time.remainingMs(boss.action.clock) + 38,
    );
    const soul = makeSoul(10);
    const data = {
        boss,
        combat: RaidCombatRules.createCombatRules(1),
        planarDistance,
        currentSoulHazard,
        nearestBody: () => boss.root.position,
        units: [soul],
        isSoulEmerging: (u) => !!u.emergence,
        clampArena,
    };
    const a = new SoulLanding(THREE, data),
        b = new SoulLanding(THREE, data);
    const origin = new THREE.Vector3(12, 0, 0);
    const p = a.chooseSoulLanding(soul, origin, soul.lastMove),
        snapshot = p.clone();
    const q = b.chooseSoulLanding(soul, new THREE.Vector3(-12, 0, 4), soul.lastMove);
    assert.notEqual(p, q);
    assert.deepEqual(p, snapshot);
    assert.ok(a.soulLandingClearance(p, currentSoulHazard(p)) >= 0);
    boss.hp = 0;
    assert.equal(a.soulLandingClearance(p, currentSoulHazard(p)), Infinity);
});

test('actor owns materialization and exactly one bounded correction before active combat clock', () => {
    const soul = makeSoul(12);
    const selections = [];
    const context = {
        clampArena,
        planarDistance,
        clamp,
        raid: { status: 'playing' },
        toward: (a, b) => b.clone().sub(a),
        setFlip: (u, angle) => u.setFlip(angle),
        currentSoulHazard: () => ({}),
        soulLandingClearance: (p) => (p.x > 5 ? 1 : -1),
        chooseSoulLanding(_u, origin, _dir, max) {
            selections.push(max);
            return origin.clone().add(new THREE.Vector3(4, 0, 0));
        },
    };
    soul.beginEmergence(context, 'restore');
    assert.equal(soul.emergenceKind, 'restore');
    assert.equal(soul.rig.scale.x, 0.32);
    assert.equal(soul.soulRemaining, 0);
    let positiveArc = false,
        ticks = 0;
    while (soul.emergence && ticks++ < 80) {
        soul.advanceEmergence(context);
        positiveArc ||= soul.root.position.y > 0;
    }
    assert.ok(positiveArc);
    assert.deepEqual(selections, [undefined, SOUL_AI.correctionMaxDistance]);
    assert.equal(soul.emergenceCorrected, true);
    assert.deepEqual(soul.root.position.toArray(), [8, 0, 0]);
    assert.equal(soul.emergence, 0);
    assert.equal(soul.emergenceKind, null);
    assert.equal(soul.soulRemaining, time.start(2000));
    assert.equal(soul.rig.scale.x, 1);
});

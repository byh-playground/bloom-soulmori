import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from '../src/vendor/three/three.module.js';
import { RaidProjectileAuthority, RaidProjectile } from '../src/raid/raid-projectile-authority.js';
import { RaidArrowFlight } from '../src/raid/simulation/arrow-flight.js';
import { SHOT } from '../src/raid/simulation/archer-specialties.js';

test('the projectile registry owns order, rollback detach/adopt and pool lifetimes per raid', () => {
    const shooter = { participant: { profile: { projectileSpeed: 0 } } };
    const start = new THREE.Vector3(0, 1, 0),
        end = new THREE.Vector3(10, 1, 0);
    const rows = [],
        otherRows = [],
        released = [];
    const ports = {
        clamp: (value, min, max) => Math.max(min, Math.min(max, value)),
        planarDistance: (a, b) => Math.hypot(a.x - b.x, a.z - b.z),
    };
    const a = new RaidProjectileAuthority({
        ...ports,
        arrows: rows,
        onRelease: (arrow) => released.push(arrow.order),
    });
    const b = new RaidProjectileAuthority({ ...ports, arrows: otherRows });
    const first = a.spawnArrowProjectile(shooter, start, end, false, 12);
    const heavy = a.spawnArrowProjectile(shooter, start, end, true, 34, SHOT.heavy, 150);
    const independent = b.spawnArrowProjectile(shooter, start, end, false, 12);
    assert.ok(first instanceof RaidProjectile);
    assert.deepEqual([first.order, heavy.order, independent.order], [0, 1, 0]);
    assert.equal(heavy.group.visible, false);
    assert.equal(heavy.age, -0.15);
    const old = a.detachAll();
    assert.equal(rows.length, 0);
    assert.deepEqual(old, [first, heavy]);
    a.adopt(heavy);
    heavy.restoreFlight({
        age: 0.12,
        flightTime: 0.41,
        arcHeight: 2,
        chargeGroup: 5,
        resonanceBoosted: null,
    });
    assert.equal(a.arrowProgress(heavy), 0.12 / 0.41);
    a.releaseDetached(first);
    a.clear();
    assert.deepEqual(released, [0, 1]);
    assert.equal(otherRows[0], independent);
    const next = a.spawnArrowProjectile(shooter, start, end, false, 7);
    assert.equal(next.order, 2);
    assert.ok(next.group === first.group || next.group === heavy.group);
});

test('delayed projectile flight resolves impacts in reverse order and removes through its owner', () => {
    const shooter = { participant: { profile: { projectileSpeed: 0 } } };
    const rows = [],
        impacted = [],
        events = [];
    const authority = new RaidProjectileAuthority({
        arrows: rows,
        clamp: (v, min, max) => Math.max(min, Math.min(max, v)),
        planarDistance: (a, b) => Math.hypot(a.x - b.x, a.z - b.z),
        onRelease: (arrow) => events.push(['release', arrow.order]),
    });
    const start = new THREE.Vector3(),
        end = new THREE.Vector3(3, 0, 0);
    const a = authority.spawnArrowProjectile(shooter, start, end, false, 1);
    const b = authority.spawnArrowProjectile(shooter, start, end, false, 1, SHOT.normal, 150);
    const flight = new RaidArrowFlight(THREE, {
        projectiles: authority,
        readPlayer: () => shooter,
        cue: () => {},
        isReplaying: () => false,
        resolveArrowImpact: (arrow) => {
            impacted.push(arrow.order);
            events.push(['impact', arrow.order]);
        },
        raid: { status: 'playing' },
        stuckArrows: { advance() {} },
    });
    flight.advance(0.05);
    assert.equal(b.group.visible, false);
    assert.equal(a.group.visible, true);
    flight.advance(1);
    assert.deepEqual(impacted, [1, 0]);
    assert.deepEqual(events, [
        ['impact', 1],
        ['release', 1],
        ['impact', 0],
        ['release', 0],
    ]);
    assert.equal(rows.length, 0);
});
import { RaidArcher } from '../src/raid/archer-state.js';
import { RaidParticipant } from '../src/raid/simulation/participant.js';
import { ArrowImpactResolver } from '../src/raid/arrow-impact.js';
import { ResonanceCast } from '../src/raid/simulation/resonance-cast.js';
import { RESONANCE } from '../src/raid/simulation/resonance.js';
import { RaidLoadout } from '../src/progression/model.js';
import { DungeonEncounter } from '../src/dungeon/simulation/encounter.js';

function actor(specialty) {
    return new RaidArcher(THREE, {
        isPlayer: true,
        isUserSoul: false,
        id: 12,
        hp: 100,
        parts: { root: new THREE.Group(), rig: new THREE.Group() },
        participant: new RaidParticipant({
            rate: 1,
            range: 15,
            shield: 0,
            power: 40,
            steal: 0.5,
            crit: 0,
            critMult: 2,
            pen: 0,
            penRatio: 0,
        }),
        specialty,
        dash: { charges: 2 },
        styleIdx: 0,
    });
}
function registry(arrows) {
    return new RaidProjectileAuthority({
        arrows,
        clamp: (x, min, max) => Math.max(min, Math.min(max, x)),
        planarDistance: (a, b) => Math.hypot(a.x - b.x, a.z - b.z),
    });
}

test('dungeon seed impact retains heal, ally-seed burst and same-tick mark replacement order', () => {
    const body = actor({ shot: SHOT.seed, seedMs: 900, seedPower: 0.25 });
    body.hp = 80;
    const dungeon = new DungeonEncounter(THREE, 1132);
    for (let tick = 0; tick < 30; tick++)
        dungeon.advance(
            0.05,
            [],
            () => {},
            () => {},
        );
    const target = dungeon.nearest(new THREE.Vector3());
    assert.ok(target);
    dungeon.markSeed(target, 91, 12, 0.8);
    const arrows = [];
    const projectiles = registry(arrows);
    const arrow = projectiles.spawnArrowProjectile(
        body,
        body.root.position,
        target.root.position,
        false,
        2,
        SHOT.seed,
        0,
        7,
    );
    const seen = [];
    const resolver = new ArrowImpactResolver({
        dungeon,
        projectiles,
        campaignRng: { nextInt: assert.fail },
        archerImpact: {},
        hitDungeonMob(target, damage) {
            seen.push('damage');
            return dungeon.damage(target, damage);
        },
        burstDungeonSeed(target, seed) {
            seen.push('burst');
            assert.equal(target.seed, null);
            assert.equal(seed.attackerId, 91);
        },
    });
    resolver.resolve(arrow);
    assert.deepEqual(seen, ['damage', 'burst']);
    assert.equal(body.hp, 81);
    assert.equal(body.resonanceCharge, 1);
    assert.equal(arrow.chargeGroup, null);
    assert.deepEqual(target.seed, { attackerId: body.id, amount: 10, time: 0.9 });
});

test('resonance cast spends the owner charge and preserves integer damage across delayed split', () => {
    const body = actor({ shot: SHOT.burst, gapMs: 120 });
    body.resonanceCharge = RESONANCE.volleys;
    body.resonanceStillMs = RESONANCE.stillMs;
    const arrows = [];
    const projectiles = registry(arrows);
    const cast = new ResonanceCast(THREE, {
        boss: { hp: 100 },
        units: [body],
        nearestBody: () => new THREE.Vector3(0, 0, 5),
        isSoulEmerging: () => false,
        tierCombat: { armor: 0 },
        spawnArrowProjectile: projectiles.spawnArrowProjectile,
    });
    cast.fire(body);
    assert.equal(body.resonanceCharge, 0);
    assert.deepEqual(
        arrows.map((a) => a.shot),
        [SHOT.resonance, SHOT.resonanceEncore],
    );
    assert.ok(arrows.every((a) => a instanceof RaidProjectile && a.flightTime === 0.39));
    const total = RaidLoadout.mitigatedDamage(
        body.participant.profile.power * RESONANCE.power,
        0,
        0,
        0,
        0,
    );
    assert.equal(
        arrows.reduce((sum, a) => sum + a.damage, 0),
        total,
    );
    assert.equal(
        arrows.reduce((sum, a) => sum + a.resonanceBoosted, 0),
        Math.round(total * 1.35),
    );
    assert.deepEqual(
        arrows.map((a) => a.age),
        [-0.13, -0.25],
    );
});

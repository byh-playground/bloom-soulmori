import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../src/vendor/three/three.module.js';
import { DungeonEncounter } from '../src/dungeon/simulation/encounter.js';
import { DungeonMob } from '../src/dungeon/simulation/mob.js';
import { DungeonBolt } from '../src/dungeon/simulation/bolt.js';
import { ROSTER } from '../src/dungeon/simulation/mob-rules.js';

test('encounter exposes actual mob owners and round-trips the same plain checkpoint schema', () => {
    const room = new DungeonEncounter(THREE, 91);
    const mob = room.nearest(new THREE.Vector3());
    assert.ok(mob instanceof DungeonMob);
    assert.throws(() => {
        mob.hp = 0;
    }, TypeError);
    assert.throws(() => {
        mob.seed = null;
    }, TypeError);
    room.markSeed(mob, 12, 17, 0.25);
    assert.equal(room.damage(mob, 3), 3);
    const saved = JSON.parse(JSON.stringify(room.snapshot()));
    assert.deepEqual(saved.mobs[mob.id].seed, { attackerId: 12, amount: 17, time: 0.25 });
    const restored = new DungeonEncounter(THREE, 91);
    restored.restore(saved);
    assert.deepEqual(restored.snapshot(), saved);
});

test('bolt owner retains mesh identity and deterministic scalar snapshot over restore', () => {
    const mesh = new THREE.Group();
    const b = new DungeonBolt(mesh, [1, 2, 3], 1, 0, 0.1, ROSTER.mushroom.damage);
    const saved = b.snapshot();
    b.advance(0.2);
    assert.equal(b.mesh, mesh);
    assert.ok(b.mesh.position.x > 1);
    assert.throws(() => {
        b.age = 2;
    }, TypeError);
    b.restore(saved);
    assert.deepEqual(b.snapshot(), saved);
    assert.throws(() => b.restore({ ...saved, damage: -1 }));
    assert.deepEqual(b.snapshot(), saved);
    assert.equal(b.mesh, mesh);
});

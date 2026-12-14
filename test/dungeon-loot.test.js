import assert from 'node:assert/strict';
import test from 'node:test';
import { createFieldLoot, MAX_FIELD_DROPS } from '../src/dungeon/loot.js';
import { createLootMarkers } from '../src/dungeon/loot-markers.js';
import { PreloadRegistry } from '../src/vendor/gamekit/three-kit.js';
import * as THREE from '../src/vendor/three/three.module.js';

const point = { x: 0, z: 0 };
const body = (id, x, freshLoot = false) => ({
    id,
    hp: 100,
    root: { position: { x, z: 0 } },
    participant: { profile: { freshLoot } },
});

test('one shared boss drop is collected once; earlier tick wins, then distance and stable ID', () => {
    const field = createFieldLoot(99, 1);
    field.boss(6, point, 100);
    assert.equal(field.drops.length, 1);
    assert.equal(field.drops[0].rarity, 1);
    field.collect([body(5, 0), body(2, 0)], 104);
    assert.equal(field.drops.length, 1, 'not collectible before the short reveal');
    const replay = createFieldLoot(1, 1);
    replay.restore(field.snapshot());
    field.collect([body(5, 0), body(2, 0)], 105);
    replay.collect([body(2, 0), body(5, 0)], 105);
    assert.deepEqual(field.snapshot(), replay.snapshot());
    assert.equal(field.forPlayer(5).receipts.length, 0);
    assert.equal(field.forPlayer(2).receipts.length, 1);
    field.collect([body(5, 0)], 107);
    assert.equal(field.forPlayer(5).receipts.length, 0);
});

test('first room catch-up exposes a shared pickup only once, not one item per player', () => {
    let normalDrops = 0;
    for (let seed = 0; seed < 100; seed++) {
        const field = createFieldLoot(seed, 1);
        for (let i = 0; i < 5; i++) field.mob(1, i, point, 10);
        normalDrops += field.drops.length;
        field.finishFirstRoom([body(1, 10, true), body(2, 10)], point, 10);
        assert.ok(field.drops.length);
        assert.ok(field.forPlayer(1).firstRoom);
        assert.equal(field.forPlayer(1).receipts.length, 0);
        field.nextRoom();
        assert.equal(field.drops.length, 0);
    }
    assert.ok(normalDrops > 12 && normalDrops < 38, normalDrops);
});

test('drops warm all rarity materials and reuse their meshes across room and rollback changes', async () => {
    const preload = new PreloadRegistry();
    const scene = new THREE.Scene();
    const draw = createLootMarkers(THREE, scene, preload);
    assert.throws(() => draw({ revision: 0, drops: [] }), /Preload resource is not ready/);
    const warmed = new Set();
    await preload.prepare(() => {
        assert.equal(scene.children.length, 5);
        for (const marker of scene.children) {
            warmed.add(marker.children[0].material);
            assert.ok(marker.children.every((mesh) => mesh.frustumCulled === false));
        }
    });
    assert.equal(scene.children.length, 0);
    assert.equal(warmed.size, 5);

    function drops(offset) {
        return Array.from({ length: MAX_FIELD_DROPS }, (_, i) => ({
            key: offset + i,
            x: i,
            z: 2,
            rarity: i % 5,
        }));
    }
    draw({ revision: 1, drops: drops(32) });
    assert.equal(scene.children.length, MAX_FIELD_DROPS);
    const pool = new Set(scene.children);
    draw({ revision: 2, drops: drops(64) });
    assert.equal(scene.children.length, MAX_FIELD_DROPS);
    for (const marker of scene.children) {
        assert.ok(pool.has(marker));
        assert.ok(warmed.has(marker.children[0].material));
        assert.ok(marker.children.every((mesh) => mesh.frustumCulled));
        assert.deepEqual(marker.position.toArray(), [marker.position.x, 0.67, 2]);
    }
    draw({ revision: 3, drops: [] });
    assert.equal(scene.children.length, 0);
});

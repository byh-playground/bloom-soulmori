import assert from 'node:assert/strict';
import test from 'node:test';
import { createFieldLoot } from '../src/dungeon/loot.js';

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

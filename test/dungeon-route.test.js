import test from 'node:test';
import assert from 'node:assert/strict';
import { BOSS_DEPTH, ROOM_EDGE, SIDES, createDungeonRoute } from '../src/dungeon/route.js';
import { SeededPRNG } from '../src/vendor/gamekit/deterministic.js';

test('on clear exactly three exits work, the entry stays locked, and every route ends at the boss', () => {
    const step = (prefix) => {
        const route = createDungeonRoute(42);
        for (const side of prefix) assert.equal(route.enter(side), true);
        if (route.boss) {
            assert.equal(route.depth, BOSS_DEPTH);
            assert.deepEqual(route.encounter(), []);
            return;
        }
        for (const [side, [x, z]] of SIDES.entries()) {
            const door = { x: x * ROOM_EDGE, z: z * ROOM_EDGE };
            assert.equal(route.crossing(door, false), -1);
            if (side === route.entry) {
                assert.equal(route.crossing(door, true), -1);
                assert.equal(route.enter(side), false);
            } else {
                assert.equal(route.crossing(door, true), side);
                assert.equal(route.crossing({ x: door.x + z * 4, z: door.z + x * 4 }, true), -1);
                step([...prefix, side]);
            }
        }
    };
    step([]);
});
test('dungeon route selection repeats independently of combat draws; the room catalog contains all five mobs', () => {
    const baseline = createDungeonRoute(42),
        same = createDungeonRoute(42),
        combat = new SeededPRNG(42);
    for (const door of [0, 1, 0]) {
        baseline.enter(door);
        for (let i = 0; i < 23; i++) combat.nextUint32();
        same.enter(door);
        assert.deepEqual(same.encounter(), baseline.encounter());
    }
    const species = new Set();
    for (let seed = 0; seed < 16; seed++) {
        const route = createDungeonRoute(seed);
        for (const door of [0, 1, 0]) {
            for (const mob of route.encounter()) species.add(mob);
            route.enter(door);
        }
    }
    assert.deepEqual([...species].sort(), ['beetle', 'boar', 'lantern', 'mushroom', 'root']);
});

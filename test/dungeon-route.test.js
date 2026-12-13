import { createRaidActors } from '../src/raid/actors.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { BOSS_DEPTH, ROOM_EDGE, SIDES, createDungeonRoute } from '../src/dungeon/route.js';
import * as THREE from '../src/vendor/three/three.module.js';
import { createDungeonEncounter } from '../src/dungeon/encounter.js';
import { DT } from '../src/raid/rules.js';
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

function encounter(seed = 42, roster = null) {
    const geometry = new THREE.BoxGeometry();
    function makeBox(x, y, z, color, { castShadow = true, ...options } = {}) {
        const m = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color, ...options }));
        m.scale.set(x, y, z);
        m.castShadow = castShadow;
        return m;
    }
    const actors = createRaidActors({
        makePart: makeBox,
        register() {},
        unregister() {},
    });
    if (roster) roster.actors = actors;
    return createDungeonEncounter(THREE, new THREE.Scene(), makeBox, seed, actors);
}
function doorBody(id, side, overrides = {}) {
    const [x, z] = SIDES[side];
    return {
        id,
        hp: 100,
        root: { position: new THREE.Vector3(x * (ROOM_EDGE - 0.5), 0, z * (ROOM_EDGE - 0.5)) },
        ...overrides,
    };
}
function clear(room) {
    for (let target; (target = room.nearest(new THREE.Vector3()));) room.damage(target, 1000);
}

test('concurrent door arrivals converge, rollback restores the old room, and rejoin restores the shared route', () => {
    const host = encounter(42),
        other = encounter(999);
    other.restore(host.snapshot());
    const west = doorBody(1, 3),
        north = doorBody(2, 0);
    assert.equal(host.tryCross([west, north]), null, 'live mobs keep all exits shut');
    clear(host);
    clear(other);
    const before = host.snapshot();
    assert.equal(host.tryCross([north, doorBody(0, 2), west]).entry, SIDES[1]);
    assert.deepEqual(other.tryCross([west, north]), { boss: false, entry: SIDES[1] });
    assert.deepEqual(host.snapshot(), other.snapshot());
    assert.equal(host.tryCross([north, west]), null, 'a racing input cannot skip the new room');
    const joined = encounter(198);
    joined.restore(host.snapshot());
    assert.deepEqual(joined.snapshot(), host.snapshot());

    other.restore(before);
    assert.equal(other.depth, 1);
    assert.deepEqual(other.snapshot(), before);
    assert.deepEqual(other.tryCross([doorBody(1, 3, { offline: true }), north]), {
        boss: false,
        entry: SIDES[2],
    });
    assert.notDeepEqual(other.snapshot().route, host.snapshot().route);
    assert.throws(() => createDungeonRoute(0).restore({ seed: 0, path: [0, 2] }), /문/);

    clear(host);
    assert.equal(host.tryCross([doorBody(0, 1)]), null, 'entry stays locked');
    assert.equal(host.tryCross([north]).boss, false);
    clear(host);
    assert.equal(host.tryCross([north]).boss, true);
    joined.restore(host.snapshot());
    assert.equal(joined.active, false);
    assert.equal(joined.depth, BOSS_DEPTH);
    assert.deepEqual(joined.snapshot(), host.snapshot());
});

test('the third-room beetle hits a player crossed between ticks only once per rush', () => {
    const roster = {};
    const room = encounter(42, roster);
    for (let depth = 1; depth < 3; depth++) {
        for (let target; (target = room.nearest(new THREE.Vector3()));) room.damage(target, 1000);
        assert.ok(room.tryCross([doorBody(0, 0)]));
    }
    const enemies = [...roster.actors.units];
    const beetle = enemies.find((enemy) => enemy.kind === 'beetle');
    assert.ok(beetle);
    for (const enemy of enemies) if (enemy !== beetle) room.damage(enemy, 1000);

    const body = { id: 7, hp: 100, root: new THREE.Group() };
    body.root.position.copy(beetle.root.position).x += 4;
    const hit = (_body, damage) => (body.hp -= damage);
    const burst = () => {};
    for (let i = 0; i < 35 && beetle.phase !== 'rush'; i++) room.advance(DT, [body], hit, burst);
    assert.equal(beetle.phase, 'rush');
    const start = beetle.root.position.clone();
    const end = start.clone().addScaledVector(beetle.dir, beetle.spec.rushSpeed * DT);
    const side = new THREE.Vector3(-beetle.dir.z, 0, beetle.dir.x);
    body.root.position.copy(start).lerp(end, 0.5).addScaledVector(side, 1.52);
    for (const point of [start, end]) assert.ok(body.root.position.distanceTo(point) > 1.55);
    room.advance(DT, [body], hit, burst);
    assert.equal(body.hp, 100 - beetle.spec.damage);
    const during = room.snapshot();
    const joined = encounter(10);
    joined.restore(during);
    assert.deepEqual(joined.snapshot(), during);
    room.advance(DT, [body], hit, burst);
    joined.advance(DT, [body], hit, burst);
    assert.equal(
        body.hp,
        100 - beetle.spec.damage,
        'a restored rush does not hit the same player twice',
    );
    assert.deepEqual(joined.snapshot(), room.snapshot());
});

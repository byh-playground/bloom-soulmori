import { createRaidActors } from '../src/raid/actors.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
    BOSS_DEPTH,
    ROOM_EDGE,
    SIDES,
    createDungeonRoute,
} from '../src/dungeon/simulation/route.js';
import * as THREE from '../src/vendor/three/three.module.js';
import { createDungeonEncounter } from '../src/dungeon/encounter.js';
import { DT } from '../src/raid/simulation/rules.js';
import {
    TrapFloor,
    trapTileCenter,
    trapPatternWeight,
    pickTrapPattern,
} from '../src/dungeon/simulation/trap-floor.js';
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
const noHit = () => {};
function tick(room) {
    room.advance(DT, [], noHit, noHit);
}
function clear(room) {
    for (let t = 0; room.remaining && t < 100; t++) {
        for (let target; (target = room.nearest(new THREE.Vector3()));) room.damage(target, 1000);
        if (room.remaining) tick(room);
    }
    assert.equal(room.remaining, 0);
}

test('room reinforcements fill vacancies from the edges, survive restore and do not open doors early', () => {
    const roster = {};
    const room = encounter(42, roster);
    for (const [reserve, total] of [
        [0, 5],
        [3, 8],
        [6, 11],
        [9, 14],
        [12, 17],
    ]) {
        if (room.trap) {
            clear(room);
            assert.equal(room.tryCross([doorBody(0, 0)]).boss, false);
            continue;
        }
        assert.equal(room.remaining, total);
        assert.equal(room.activeMobs, 5);
        assert.equal(room.reserves, reserve);
        const nextDoor = doorBody(0, 0);
        if (reserve) {
            for (const mob of [...roster.actors.units]) room.damage(mob, 1000);
            assert.equal(room.activeMobs, 0);
            assert.equal(room.tryCross([nextDoor]), null);
            const vacancy = room.snapshot();
            const clone = encounter(12);
            clone.restore(vacancy);
            tick(room);
            tick(clone);
            assert.deepEqual(clone.snapshot(), room.snapshot());
            assert.equal(room.activeMobs, Math.min(reserve, 5));
            assert.equal(room.remaining, reserve);
            const [mob] = roster.actors.units;
            const start = mob.root.position.clone();
            assert.equal(Math.max(Math.abs(start.x), Math.abs(start.z)), ROOM_EDGE - 0.4);
            const entry = SIDES[room.entry];
            assert.ok(entry[0] * start.x + entry[1] * start.z < ROOM_EDGE - 1);
            assert.equal(mob.phase, 'enter');
            assert.equal(room.damage(mob, 1000), 0);
            assert.equal(room.nearest(start), null);
            for (let n = 0; n < 5; n++) tick(room);
            const midair = room.snapshot();
            assert.ok(mob.root.position.y > start.y + 2);
            clone.restore(midair);
            assert.deepEqual(clone.snapshot(), midair);
            for (let n = 0; n < 5; n++) {
                tick(room);
                tick(clone);
            }
            assert.deepEqual(clone.snapshot(), room.snapshot());
            assert.equal(mob.phase, 'idle');
            assert.equal(mob.root.position.y, start.y);
            assert.ok(
                Math.max(Math.abs(mob.root.position.x), Math.abs(mob.root.position.z)) <
                    ROOM_EDGE - 5,
            );
            room.restore(vacancy);
            assert.equal(roster.actors.units.length, 0);
            room.restore(midair);
            assert.equal(roster.actors.units.length, Math.min(reserve, 5));
        }
        while (room.remaining) {
            const target = room.nearest(new THREE.Vector3());
            if (target) room.damage(target, 1000);
            tick(room);
            assert.ok(room.activeMobs <= 5);
            assert.ok(roster.actors.units.length <= 5);
            if (room.remaining) assert.equal(room.tryCross([nextDoor]), null);
        }
        assert.equal(room.tryCross([nextDoor]).boss, total === 17);
    }
    assert.equal(room.active, false);
});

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
    for (let depth = 3; depth < BOSS_DEPTH; depth++) {
        clear(host);
        assert.equal(host.tryCross([north]).boss, depth === BOSS_DEPTH - 1);
    }
    joined.restore(host.snapshot());
    assert.equal(joined.active, false);
    assert.equal(joined.depth, BOSS_DEPTH);
    assert.deepEqual(joined.snapshot(), host.snapshot());
});

test('the third-room beetle hits a player crossed between ticks only once per rush', () => {
    const roster = {};
    const room = encounter(42, roster);
    for (let depth = 1; depth < 3; depth++) {
        clear(room);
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

test('grounded mobs separate replayably at a corner without shifting an active warning', () => {
    const room = encounter();
    const start = room.snapshot();
    const edge = ROOM_EDGE - 1;
    for (const mob of start.mobs) {
        mob.position = [edge, 0.27, edge];
        mob.phase = 'idle';
        mob.cooldown = 8;
    }
    // The first mob is already warning; it may push other bodies but not move itself.
    start.mobs[0].phase = 'windup';
    room.restore(start);
    const replica = encounter();
    replica.restore(start);
    for (let step = 0; step < 4; step++) {
        tick(room);
        tick(replica);
    }
    const final = room.snapshot();
    assert.deepEqual(replica.snapshot(), final);
    assert.deepEqual(final.mobs[0].position, [edge, 0.27, edge]);
    assert.equal(final.mobs[0].phase, 'windup');
    for (const [index, mob] of final.mobs.entries()) {
        const [x, , z] = mob.position;
        assert.ok(Math.abs(x) <= edge && Math.abs(z) <= edge);
        for (const neighbor of final.mobs.slice(index + 1)) {
            assert.ok(Math.hypot(x - neighbor.position[0], z - neighbor.position[2]) >= 1.88);
        }
    }
});

test('exactly one hidden trap room replaces a middle room for every run seed', () => {
    for (let seed = 0; seed < 64; seed++) {
        const route = createDungeonRoute(seed);
        let traps = 0;
        while (!route.boss) {
            if (route.trap) {
                assert.ok(route.depth >= 2 && route.depth <= 4);
                assert.deepEqual(route.encounter(), ['root']);
                traps++;
            }
            route.enter(0);
        }
        assert.equal(traps, 1);
        assert.equal(route.trap, false);
    }
});

test('trap weights fall on repeats without enforcing an order or count', () => {
    assert.deepEqual(
        [1, 2, 3, 4].map((n) => trapPatternWeight(0, 0, n)),
        [0.5, 0.25, 0.125, 0.0625],
    );
    assert.equal(trapPatternWeight(0, 1, 7), 1);
    assert.equal(pickTrapPattern(0.1, 0, 2), 0);
    assert.equal(pickTrapPattern(0.13, 0, 2), 1);
    const floor = new TrapFloor(42, 186);
    const replica = new TrapFloor(42, 186);
    const hits = new Map();
    for (let tick = 1; tick < 1750; tick++) {
        if (tick % 120 === 0) replica.restore(floor.snapshot());
        const pulse = floor.advance();
        assert.equal(replica.advance(), pulse);
        assert.deepEqual(replica.frame(), floor.frame());
        if (pulse) {
            const frame = floor.frame();
            assert.equal(frame.live, true);
            assert.ok(frame.tiles.length && frame.tiles.length < 36);
            hits.set(frame.key, (hits.get(frame.key) ?? 0) + 1);
        }
    }
    assert.ok(hits.size > 20 && [...hits.values()].every((count) => count === 1));
});

test('one warden and player take trap hits, rollback preserves flight, and only death opens the door', () => {
    const room = encounter(42);
    const door = doorBody(0, 0);
    while (!room.trap) {
        clear(room);
        room.tryCross([door]);
    }
    const save = room.snapshot();
    const { seed } = save.route;
    const route = createDungeonRoute(seed);
    route.restore(save.route);
    const floor = new TrapFloor(seed, route.key);
    while (!floor.advance()) {}
    const { x, z } = trapTileCenter(floor.frame().tiles[0]);
    save.trap = { ...floor.snapshot(), tick: floor.snapshot().tick - 1 };
    save.mobs[0].position = [x, 0.27, z];
    assert.equal(save.mobs.length, 1);
    assert.equal(save.mobs[0].hp, 3500);
    room.restore(save);
    let hits = 0;
    const body = doorBody(1, 1);
    body.root.position.set(x, 0, z);
    room.advance(
        DT,
        [body],
        (_u, damage, _origin, push, lift) => {
            assert.deepEqual([damage, push, lift], [24, 7, 5]);
            hits++;
        },
        noHit,
    );
    assert.equal(hits, 1);
    const struck = room.snapshot();
    assert.equal(struck.mobs[0].hp, 3475);
    assert.ok(struck.flight);
    assert.equal(room.tryCross([door]), null);
    const peer = encounter(12);
    peer.restore(JSON.parse(JSON.stringify(struck)));
    assert.deepEqual(peer.snapshot(), struck);
    tick(room);
    tick(peer);
    assert.ok(room.snapshot().mobs[0].position[1] > 0.27);
    assert.deepEqual(peer.snapshot(), room.snapshot());
    while (!floor.advance()) {}
    const finalTile = trapTileCenter(floor.frame().tiles[0]);
    const before = room.snapshot();
    before.trap = { ...floor.snapshot(), tick: floor.snapshot().tick - 1 };
    Object.assign(before.mobs[0], {
        hp: 25,
        position: [finalTile.x, 0.27, finalTile.z],
    });
    before.flight = null;
    room.restore(before);
    const kills = [];
    room.advance(DT, [], noHit, noHit, (mob, damage) => {
        kills.push(room.damage(mob, damage));
    });
    assert.deepEqual(kills, [25], 'a final floor hit, not the passage of time, unlocks doors');
    assert.equal(room.remaining, 0);
    for (let i = 0; i < 200; i++) tick(room);
    assert.equal(room.remaining, 0);
    assert.equal(room.snapshot().trap.tick, before.trap.tick + 201);
    assert.ok(room.tryCross([door]));
    assert.equal(room.trap, false);
    peer.restore(save);
    assert.equal(peer.snapshot().mobs[0].hp, 3500);
    assert.equal(peer.snapshot().flight, null);
});

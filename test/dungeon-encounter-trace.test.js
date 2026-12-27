import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import * as THREE from '../src/vendor/three/three.module.js';
import { createRaidActors } from '../src/raid/actors.js';
import { PresentedDungeonEncounter } from '../src/dungeon/encounter.js';
const makePresentedDungeonEncounter = (...args) => new PresentedDungeonEncounter(...args);
import { DungeonEncounter } from '../src/dungeon/simulation/encounter.js';
import {
    DungeonRoute,
    MAX_DUNGEON_MOBS,
    ROOM_EDGE,
    SIDES,
} from '../src/dungeon/simulation/route.js';
import { DT } from '../src/raid/simulation/rules.js';

function makeEncounter(factory, seed) {
    const geometry = new THREE.BoxGeometry();
    function box(x, y, z, color, { castShadow = true, ...options } = {}) {
        const mesh = new THREE.Mesh(
            geometry,
            new THREE.MeshStandardMaterial({ color, ...options }),
        );
        mesh.scale.set(x, y, z);
        mesh.castShadow = castShadow;
        return mesh;
    }
    const actors = createRaidActors({ makePart: box, register() {}, unregister() {} });
    return { room: factory(THREE, new THREE.Scene(), box, seed, actors), actors };
}

function runTrace(factory, seeds, includeActorCount = true) {
    const digest = createHash('sha256');
    const counters = {
        ticks: 0,
        hits: 0,
        seeds: 0,
        bolts: 0,
        rushes: 0,
        windups: 0,
        entries: 0,
        doors: 0,
    };
    for (const seed of seeds) {
        const { room, actors } = makeEncounter(factory, seed);
        const route = new DungeonRoute(seed);
        const players = Array.from({ length: 3 }, (_, i) => ({
            id: 41 + i,
            hp: 100,
            offline: false,
            emergenceKind: null,
            root: { position: new THREE.Vector3() },
        }));
        let hitEvents = [];
        function hit(body, damage, origin, force, lift) {
            hitEvents.push([body.id, damage, origin.toArray(), force, lift]);
            counters.hits++;
        }
        function onSeed(mob, value) {
            if (!route.trap) counters.seeds++;
            room.damage(mob, value.amount);
        }
        for (let depth = 1; depth <= 5; depth++) {
            for (let tick = 0; !route.trap && tick < 150; tick++) {
                for (const [i, player] of players.entries()) {
                    const angle = tick * 0.087 + i * 2.17 + seed * 0.3;
                    player.root.position.set(
                        Math.cos(angle) * (3 + i * 3),
                        tick % 19 === 0 ? 2 : 0,
                        Math.sin(angle) * (4 + i),
                    );
                    player.offline = i === 2 && tick % 7 === 0;
                }
                if (tick % 23 === 2) {
                    const target = room.nearest(players[0].root.position);
                    if (target) room.markSeed(target, players[0].id, 17, DT * 2);
                }
                if (tick % 12 === 5) {
                    const target = room.nearest(players[1].root.position);
                    if (target) room.damage(target, 19);
                }
                room.advance(DT, players, hit, onSeed);
                const state = room.snapshot();
                counters.ticks++;
                counters.bolts += state.bolts.length;
                counters.rushes += state.mobs.filter((m) => m.phase === 'rush').length;
                counters.windups += state.mobs.filter((m) => m.phase === 'windup').length;
                counters.entries += state.mobs.filter((m) => m.phase === 'enter').length;
                digest.update(
                    JSON.stringify(
                        [state, hitEvents, ...(includeActorCount ? [actors.units.length] : [])],
                        // Normalize low bits of trig across engines; offline A/B also compared raw bytes.
                        (_, value) =>
                            typeof value === 'number' && Number.isFinite(value)
                                ? Math.round(value * 1e8) / 1e8
                                : value,
                    ),
                );
                hitEvents = [];
                if (tick % 37 === 19) {
                    const saved = JSON.parse(JSON.stringify(state));
                    room.restore(saved);
                    assert.deepEqual(room.snapshot(), saved);
                }
            }
            for (let tick = 0; room.remaining && tick < 200; tick++) {
                for (let m; (m = room.nearest(players[0].root.position));) room.damage(m, 100000);
                room.advance(DT, [], hit, onSeed);
            }
            assert.equal(room.remaining, 0);
            assert.ok(room.activeMobs <= MAX_DUNGEON_MOBS);
            const exit = (room.entry + 1 + (seed % 3)) % SIDES.length;
            const [x, z] = SIDES[exit];
            players[0].root.position.set((ROOM_EDGE - 0.5) * x, 0, (ROOM_EDGE - 0.5) * z);
            digest.update(JSON.stringify(room.tryCross(players)));
            route.enter(exit);
            counters.doors++;
        }
        assert.equal(room.active, false);
        assert.equal(room.depth, 6);
    }
    return { digest: digest.digest('hex'), counters };
}

test('normal rooms preserve the v0.23.3 encounter trace and door order', () => {
    const trace = runTrace(
        makePresentedDungeonEncounter,
        Array.from({ length: 12 }, (_, i) => i + 17),
    );
    assert.deepEqual(trace.counters, {
        ticks: 7200,
        hits: 674,
        seeds: 336,
        bolts: 3272,
        rushes: 1942,
        windups: 12954,
        entries: 1289,
        doors: 60,
    });
    assert.equal(trace.digest, 'f5cfd6c9231408fa782b0703de6d68d1666c80164572c27048c3af12537dba8b');
});

test('headless dungeon produces the same 7200-tick combat and rollback trace without art', () => {
    const seeds = Array.from({ length: 12 }, (_, i) => i + 17);
    const headless = (THREE, _scene, _box, seed) => new DungeonEncounter(THREE, seed);
    assert.deepEqual(
        runTrace(headless, seeds, false),
        runTrace(makePresentedDungeonEncounter, seeds, false),
    );
});

test('the headless trap room preserves floor patterns, damage and warden knockback', () => {
    const seed = 91;
    const { room: view } = makeEncounter(makePresentedDungeonEncounter, seed);
    const authority = new DungeonEncounter(THREE, seed);
    const unit = {
        id: 42,
        hp: 100,
        offline: false,
        emergenceKind: null,
        root: { position: new THREE.Vector3() },
    };
    while (!authority.trap && authority.active) {
        for (const room of [view, authority]) {
            for (let tick = 0; room.remaining && tick < 200; tick++) {
                for (let m; (m = room.nearest(unit.root.position));) room.damage(m, 100000);
                room.advance(
                    DT,
                    [],
                    () => {},
                    () => {},
                );
            }
            assert.equal(room.remaining, 0);
            const [x, z] = SIDES[(room.entry + 1) % SIDES.length];
            unit.root.position.set((ROOM_EDGE - 0.5) * x, 0, (ROOM_EDGE - 0.5) * z);
            assert.ok(room.tryCross([unit]));
        }
    }
    assert.equal(authority.trap, true);
    const hits = [[], []];
    let flights = 0;
    for (let tick = 0; tick < 500; tick++) {
        unit.root.position.set(Math.sin(tick / 5) * 13, 0, Math.cos(tick / 3) * 13);
        for (const [i, room] of [view, authority].entries()) {
            room.advance(
                DT,
                [unit],
                (_, damage, origin) => hits[i].push([tick, damage, origin.x, origin.y, origin.z]),
                () => {},
            );
        }
        const expected = authority.snapshot();
        assert.deepEqual(view.snapshot(), expected);
        if (expected.flight) flights++;
        if (tick % 31 === 8) {
            for (const room of [view, authority]) {
                room.restore(JSON.parse(JSON.stringify(expected)));
                assert.deepEqual(room.snapshot(), expected);
            }
        }
    }
    assert.deepEqual(hits[0], hits[1]);
    assert.ok(hits[0].length > 0);
    assert.ok(flights > 0);
});

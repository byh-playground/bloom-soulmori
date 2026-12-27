import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../src/vendor/three/three.module.js';
import { SoulRemnants } from '../src/raid/soul-remnants.js';
import { BASE } from '../src/progression/model.js';

test('worlds keep independent owner lookup even while another world advances at the same tick', () => {
    function world(id) {
        const owner = {
            id,
            isPlayer: true,
            hp: 10,
            root: new THREE.Group(),
            participant: { profile: { pickup: BASE.pickup } },
        };
        const dead = {
            id: 100 + id,
            ownerId: id,
            isUserSoul: true,
            hp: 0,
            root: new THREE.Group(),
            participant: { deaths: 1 },
            reformAtWisp() {
                this.hp = 1;
            },
        };
        let interleave;
        let cues = 0;
        const remnants = new SoulRemnants(THREE, {
            actors: { addEffect() {}, removeEffect() {} },
            effects: {
                makeWisp: () => ({ core: new THREE.Group(), halo: new THREE.Group() }),
                removeWisp() {},
            },
            readPlayer: () => owner,
            players: () => ({
                *values() {
                    yield owner;
                    interleave?.();
                },
            }),
            planarDistance: (a, b) => Math.hypot(a.x - b.x, a.z - b.z),
            cue() {
                cues++;
            },
            spawnSoulBurst() {},
            combat: { arenaEdge: 30 },
            clamp: (x, a, b) => Math.min(b, Math.max(a, x)),
        });
        remnants.spawnSoulWisp(dead);
        return {
            owner,
            dead,
            remnants,
            hook(fn) {
                interleave = fn;
            },
            cues: () => cues,
        };
    }
    const one = world(1),
        two = world(2);
    one.hook(() => two.remnants.advanceSoulRemnants(0, 13));
    one.remnants.advanceSoulRemnants(0, 13);
    for (const w of [one, two]) {
        assert.equal(w.dead.hp, 1);
        assert.equal(w.cues(), 1);
        assert.equal(w.remnants.soulWisps.length, 0);
    }
});

test('rollback restores the exact remnant object, position, velocity and collection order', () => {
    const world = new SoulRemnants(THREE, {
        actors: { addEffect() {}, removeEffect() {} },
        effects: {
            makeWisp: () => ({ core: new THREE.Group(), halo: new THREE.Group() }),
            removeWisp() {},
        },
    });
    const a = {
            id: 1,
            isUserSoul: true,
            hp: 0,
            root: new THREE.Group(),
            participant: { deaths: 1 },
        },
        b = { ...a, id: 2 };
    world.spawnSoulWisp(a);
    world.spawnSoulWisp(b);
    const [wa, wb] = world.soulWisps;
    const old = world.detachForCheckpoint();
    assert.equal(world.soulWisps.length, 0);
    const record = (s) => ({ soulId: s.id, position: [1, 2, 3], vel: [4, 5, 6] });
    world.restoreCheckpoint(
        [record(b), record(a)],
        null,
        new Map([
            [1, a],
            [2, b],
        ]),
        old,
    );
    assert.equal(world.soulWisps[0], wb);
    assert.equal(world.soulWisps[1], wa);
    assert.deepEqual(wa.group.position.toArray(), [1, 2, 3]);
    assert.deepEqual(wb.vel.toArray(), [4, 5, 6]);
    world.removeOwned(new Set([b]));
    assert.deepEqual(world.soulWisps, [wa]);
});

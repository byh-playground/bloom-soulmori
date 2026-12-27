import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import * as THREE from '../src/vendor/three/three.module.js';
import { RaidAuthorityState } from '../src/raid/simulation/raid-authority-state.js';
import { BearRig } from '../src/raid/bear.js';
import { BoarRig } from '../src/raid/boar.js';
import { ToadRig } from '../src/raid/toad.js';
import { WyvernRig } from '../src/raid/wyvern.js';

test('the real mounted raid loads and attaches all six tier creature types, including twins', async () => {
    // Resolve the same Three.js module as the browser import map; no source rewriting.
    const hooks = registerHooks({
        resolve(specifier, context, nextResolve) {
            return nextResolve(
                specifier === 'three'
                    ? new URL('../src/vendor/three/three.module.js', import.meta.url).href
                    : specifier,
                context,
            );
        },
    });
    const document = globalThis.document;
    globalThis.document = { getElementById: () => null };
    try {
        const { RaidEncounterMount } = await import('../src/raid/raid-mount-encounter.js');
        for (const [index, Rig] of [
            BearRig,
            BoarRig,
            ToadRig,
            WyvernRig,
            BoarRig,
            null,
        ].entries()) {
            const dungeonTier = index + 1;
            const foundation = new RaidAuthorityState({ launchSeed: 91, dungeonTier });
            const scene = new THREE.Scene();
            const registered = [];
            const visual = {
                scene,
                camera: new THREE.PerspectiveCamera(),
                camOffset: new THREE.Vector3(),
                bossPresentation: {
                    makePart: () => new THREE.Group(),
                    register: (root) => registered.push(root),
                },
            };
            const encounter = new RaidEncounterMount();
            encounter.prepareBossState({
                foundation,
                visual,
                options: { dungeonTier, launchSeed: 91 },
            });
            await encounter.loadBossCreature({ foundation, visual });
            if (Rig) {
                assert.ok(encounter.creature instanceof Rig, 'wrong tier rig ' + dungeonTier);
                assert.equal(encounter.creature.root.parent, encounter.boss.root);
                assert.equal(encounter.boss.torso.visible, false);
                assert.equal(encounter.boss.leftLeg.visible, false);
                assert.equal(encounter.boss.rightLeg.visible, false);
                assert.equal(registered.length, 0);
                encounter.creature.animate();
            } else {
                assert.equal(encounter.creature, undefined);
                assert.deepEqual(registered, [encounter.boss.root]);
                assert.equal(encounter.boss.torso.visible, true);
            }
            if (dungeonTier === 5) {
                assert.ok(encounter.twin instanceof BoarRig);
                assert.notEqual(encounter.twin.root, encounter.creature.root);
                assert.equal(encounter.twin.root.parent, scene);
                assert.equal(encounter.boss.root.position.z, -10);
                encounter.twin.animate();
            } else assert.equal(encounter.twin, null);
        }
    } finally {
        globalThis.document = document;
        hooks.deregister();
    }
});

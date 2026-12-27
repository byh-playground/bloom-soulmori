import { PreloadRegistry } from '../src/vendor/gamekit/three-kit.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from '../src/vendor/three/three.module.js';
import { RaidEffectBatch } from '../src/raid/effect-presentation.js';

test('primed effect batches stay reusable without leaving standby draws in the raid scene', async () => {
    const scene = new THREE.Scene();
    const box = new THREE.BoxGeometry(1, 1, 1);
    const preload = new PreloadRegistry();
    const effects = new RaidEffectBatch(
        THREE,
        { setTransparentSort() {} },
        scene,
        (_w, _h, _d, color, { castShadow = true, receiveShadow = false, ...options }) => {
            const mesh = new THREE.Mesh(box, new THREE.MeshStandardMaterial({ ...options, color }));
            mesh.castShadow = castShadow;
            mesh.receiveShadow = receiveShadow;
            return mesh;
        },
        preload,
    ).registerWarmup();
    const pinned = [];
    await preload.prepare(() => {
        scene.traverse((mesh) => {
            if (mesh.isInstancedMesh) pinned.push(mesh);
        });
    });
    assert.equal(pinned.length, 5);
    assert.ok(pinned.every((mesh) => mesh.count === 1 && mesh.parent === null));

    const wisp = effects.makeWisp();
    wisp.halo.rotation.x = 2;
    const group = new THREE.Group();
    group.add(wisp.core, wisp.halo);
    effects.removeWisp({ ...wisp, group });
    const reused = effects.makeWisp();
    assert.equal(reused.halo, wisp.halo);
    assert.equal(reused.halo.rotation.x, 0);

    const shockwave = effects.makeGround('shockwave', 0xffffff, 1);
    shockwave.scale.setScalar(5);
    effects.removeGround(shockwave);
    const next = effects.makeGround('shockwave', 0x123456, 0.4);
    assert.equal(next, shockwave);
    assert.deepEqual(next.scale.toArray(), [1, 1, 1]);
    assert.equal(next.material.color.getHex(), 0x123456);
    assert.equal(next.material.opacity, 0.4);
});

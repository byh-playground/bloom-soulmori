import { PreloadRegistry } from '../src/vendor/gamekit/three-kit.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../src/vendor/three/three.module.js';
import { SHOT } from '../src/raid/simulation/archer-specialties.js';
import { createResonanceVfx } from '../src/raid/resonance-vfx.js';

test('resonance stamps each shooter independently and keeps the reduced-motion layer readable', async () => {
    const scene = new THREE.Scene();
    const preload = new PreloadRegistry();
    const vfx = createResonanceVfx(THREE, scene, preload);
    const layer = scene.getObjectByName('Raid Resonance Unit VFX');
    await preload.prepare(() => assert.equal(layer.count, 1));
    assert.equal(layer.visible, false);
    const shooter = (x, look, hp = 1) => ({
        hp,
        root: { position: new THREE.Vector3(x, 0, x + 1) },
        participant: { profile: { look } },
    });
    const cast = (body, age, { reduced = false, local = true, shot = SHOT.resonance } = {}) =>
        vfx.add({ shooter: body, start: body.root.position, shot, age }, reduced, local);

    vfx.begin();
    cast(shooter(1, 'feather'), -0.05);
    cast(shooter(2, 'sprout'), -0.05, { reduced: true });
    cast(shooter(3, 'bunny', 0), -0.05);
    cast(shooter(4, 'bunny'), -0.05, { shot: SHOT.resonanceEncore });
    vfx.submit();
    assert.equal(layer.count, 3);
    const matrix = new THREE.Matrix4();
    assert.deepEqual(
        [0, 1, 2].map((index) => {
            layer.getMatrixAt(index, matrix);
            return matrix.elements[12];
        }),
        [1, 1, 2],
    );

    vfx.begin();
    cast(shooter(3, 'bunny'), 0.025, { local: false });
    cast(shooter(4, 'feather'), 0.025);
    cast(shooter(5, 'sprout'), 0.135);
    cast(shooter(6, 'sprout'), 0.05, { shot: SHOT.seed });
    vfx.submit();
    assert.equal(layer.count, 4);

    vfx.begin();
    vfx.submit();
    assert.equal(layer.visible, false);
    assert.equal(layer.count, 0);
});

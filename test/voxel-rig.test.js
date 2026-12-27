import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../src/vendor/three/three.module.js';
import { VoxelRig } from '../src/raid/voxel-rig.js';
test('voxel batches retain independent material, matrix and filtered-color upload caches', () => {
    const rig = new VoxelRig(T);
    const joint = rig.joint(rig.rig, 1, 2, 3),
        armor = rig.joint(rig.rig, 4, 5, 6);
    armor.userData.threshold = 0.3;
    rig.box(joint, 0xffffff, 1, 0, 0, 1, 1, 1, 0, 0, 0, 1);
    rig.box(armor, 0xff0000, 0, 0, 0, 1, 1, 1);
    const a = rig.build(),
        b = rig.build(),
        [first, second] = rig.root.children;
    a.submit(0.9, 0.15);
    b.submit(0.1, 0.1);
    assert.equal(first.count, 2);
    assert.equal(second.count, 1);
    assert.notEqual(a.material, b.material);
    const matrix = new T.Matrix4();
    first.getMatrixAt(0, matrix);
    assert.deepEqual(matrix.elements.slice(12, 15), [2, 2, 3]);
    const colors = first.instanceColor.version;
    const matrices = first.instanceMatrix.version;
    a.submit(0.9, 0.15);
    assert.equal(first.instanceColor.version, colors);
    assert.equal(first.instanceMatrix.version, matrices + 1);
    a.submit(0.1, 0.8);
    assert.equal(first.count, 1);
    assert.equal(first.instanceColor.version, colors + 1);
    assert.equal(second.instanceColor.version, 1);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { Group, Vector3 } from '../src/vendor/three/three.module.js';
import { PresentationRuntime } from '../src/vendor/gamekit/multiplayer.js';
import {
    applyRaidRenderPose,
    captureRaidRenderPose,
    createRaidDrawGate,
    RaidRenderPose,
    sampleArrowArc,
} from '../src/raid/render-presentation.js';

test('Three Euler rotations survive a GameKit sample without changing simulation transforms', () => {
    const group = new Group();
    assert.equal(Object.hasOwn(group.rotation, 'x'), false);
    const source = {};
    const view = new PresentationRuntime({ stepMs: 50 });
    const entities = [{ id: 'player', generation: 0, type: RaidRenderPose, source }];
    const capture = (sequence, timeMs, mode) =>
        view.capture({ revision: 0, sequence, timeMs, mode, entities }, timeMs);
    group.rotation.set(0.2, 0.4, 0.6);
    captureRaidRenderPose(source, group, 0.2);
    capture(0, 0, 'reset');
    group.position.set(4, 2, -1);
    group.rotation.set(0.6, 1.2, 0.2);
    captureRaidRenderPose(source, group, 0.6);
    capture(1, 50, 'continuous');
    const pose = view.frame(75).modelFor(source);
    assert(pose.rx > 0.2 && pose.rx < 0.6);
    assert(pose.flight > 0.2 && pose.flight < 0.6);
    const restore = captureRaidRenderPose({}, group);
    applyRaidRenderPose(group, pose);
    group.updateMatrixWorld();
    assert(group.matrixWorld.elements.every(Number.isFinite));
    applyRaidRenderPose(group, restore);
    assert.deepEqual(group.position.toArray(), [4, 2, -1]);
    assert.deepEqual(group.rotation.toArray().slice(0, 3), [0.6, 1.2, 0.2]);
});

test('60 draw target decimates high refresh RAF without catch-up bursts', () => {
    for (const hz of [60, 120, 144, 165, 240]) {
        const draw = createRaidDrawGate();
        const samples = Array.from({ length: hz * 2 }, (_, i) => (1000 * i) / hz);
        const accepted = samples.filter(draw);
        assert.equal(accepted.length, 120, String(hz));
    }
    const draw = createRaidDrawGate();
    assert.equal(draw(0), true);
    assert.equal(draw(50), true);
    assert.equal(draw(51), false);
    assert.equal(draw(66.67), true);
});

test('projectile arc stays continuous between confirmed flight phases', () => {
    const a = { start: new Vector3(0, 1, 0), end: new Vector3(10, 1, 0), arcHeight: 4 };
    const out = new Vector3();
    assert.deepEqual(sampleArrowArc(out, a, 0).toArray(), [0, 1, 0]);
    assert.deepEqual(sampleArrowArc(out, a, 0.5).toArray(), [5, 5, 0]);
    assert.equal(sampleArrowArc(out, a, 0.55).x, 5.5);
});

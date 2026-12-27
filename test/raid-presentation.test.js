import { RaidArrowPath } from '../src/raid/simulation/arrow-arc.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { Group, Vector3 } from '../src/vendor/three/three.module.js';
import { PresentationRuntime } from '../src/vendor/gamekit/multiplayer.js';
import { FramePacer } from '../src/vendor/gamekit/simloop.js';
import { RaidRenderPose, RAID_RENDER_MIN_HZ } from '../src/raid/render-presentation.js';

test('Three Euler rotations survive a GameKit sample without changing simulation transforms', () => {
    const group = new Group();
    assert.equal(Object.hasOwn(group.rotation, 'x'), false);
    // GameKit may supply its frame context as an additional capture argument.
    assert.equal(RaidRenderPose.capture({}, group, { tick: 1 }).flight, 0);
    const source = {};
    const view = new PresentationRuntime({ stepMs: 50 });
    const entities = [{ id: 'player', generation: 0, type: RaidRenderPose, source }];
    const capture = (sequence, timeMs, mode) =>
        view.capture({ revision: 0, sequence, timeMs, mode, entities }, timeMs);
    group.rotation.set(0.2, 0.4, 0.6);
    RaidRenderPose.captureTransform(source, group, 0.2);
    capture(0, 0, 'reset');
    group.position.set(4, 2, -1);
    group.rotation.set(0.6, 1.2, 0.2);
    RaidRenderPose.captureTransform(source, group, 0.6);
    capture(1, 50, 'continuous');
    const pose = view.frame(75).modelFor(source);
    assert(pose.rx > 0.2 && pose.rx < 0.6);
    assert(pose.flight > 0.2 && pose.flight < 0.6);
    const restore = RaidRenderPose.captureTransform({}, group);
    RaidRenderPose.apply(group, pose);
    group.updateMatrixWorld();
    assert(group.matrixWorld.elements.every(Number.isFinite));
    RaidRenderPose.apply(group, restore);
    assert.deepEqual(group.position.toArray(), [4, 2, -1]);
    assert.deepEqual(group.rotation.toArray().slice(0, 3), [0.6, 1.2, 0.2]);
});

test('GameKit paces the raid in equal refresh intervals after warm-up', () => {
    for (const [hz, stride] of [
        [30, 1],
        [60, 1],
        [90, 1],
        [120, 2],
        [144, 2],
        [165, 2],
        [240, 4],
    ]) {
        const draw = new FramePacer({ minHz: RAID_RENDER_MIN_HZ });
        const samples = Array.from({ length: hz * 2 }, (_, i) => (1000 * i) / hz);
        const accepted = samples.filter((now) => draw.accept(now)).filter((now) => now > 500);
        assert(accepted.length > 1, String(hz));
        const expectedGap = (1000 * stride) / hz;
        for (let i = 1; i < accepted.length; i++) {
            assert(Math.abs(accepted[i] - accepted[i - 1] - expectedGap) < 0.01, String(hz));
        }
    }
});

test('projectile arc stays continuous between confirmed flight phases', () => {
    const a = { start: new Vector3(0, 1, 0), end: new Vector3(10, 1, 0), arcHeight: 4 };
    const out = new Vector3();
    assert.deepEqual(RaidArrowPath.sample(out, a, 0).toArray(), [0, 1, 0]);
    assert.deepEqual(RaidArrowPath.sample(out, a, 0.5).toArray(), [5, 5, 0]);
    assert.equal(RaidArrowPath.sample(out, a, 0.55).x, 5.5);
});

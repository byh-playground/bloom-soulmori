import assert from 'node:assert/strict';
import test from 'node:test';
import { DASH_TURN_PHASE, DashMotion } from '../src/raid/simulation/dash-motion.js';
import { Group, Vector3 } from '../src/vendor/three/three.module.js';
import { DashRollPose } from '../src/raid/dash-roll.js';

test('dash front-loads distance and integrates to the same endpoint including the partial tick', () => {
    assert.equal(DashMotion.distanceAt(-1), 0);
    assert.equal(DashMotion.distanceAt(1.2), 1);
    const distance = 5.74;
    const duration = 280;
    let sum = 0;
    let last = 0;
    for (let tick = 1; tick <= 9; tick++) {
        const next = DashMotion.distanceAt((tick * 1000) / 30 / duration);
        assert(next > last);
        sum += (next - last) * distance;
        last = next;
    }
    assert(Math.abs(sum - distance) < 1e-10);
    assert(DashMotion.distanceAt(DASH_TURN_PHASE) > 0.55);
    assert(DashMotion.distanceAt(0.52) > 0.75);
    const step = (t) => DashMotion.distanceAt(t + 0.001) - DashMotion.distanceAt(t);
    assert(step(0.4) < step(0.2));
    assert(step(0.6) < step(0.4));
    assert(Math.abs(step(0.8) - step(0.6)) < 1e-12);
});

test('the approved roll crosses 90° at brake onset and keeps the 375° landing overshoot', () => {
    const ninety = Math.PI / 2;
    assert(DashRollPose.sample(DASH_TURN_PHASE - 0.01).angle < ninety);
    assert(Math.abs(DashRollPose.sample(DASH_TURN_PHASE).angle - ninety) < 1e-12);
    assert(DashRollPose.sample(DASH_TURN_PHASE + 0.01).angle > ninety);
    assert(DashRollPose.sample(0.67).tuck > 0.95);
    assert(Math.abs(DashRollPose.sample(1).angle - (375 * Math.PI) / 180) < 1e-12);
    assert.equal(DashRollPose.sample(1, true).angle, 2 * Math.PI);
});

test('landing blends the displayed turn without changing aim or the saved pose', () => {
    const pose = new DashRollPose();
    const parts = ['root', 'rig', 'legL', 'legR', 'armL', 'armR', 'bowPivot'];
    const unit = Object.fromEntries(parts.map((part) => [part, new Group()]));
    unit.dashDirection = new Vector3(0, 0, 1);
    unit.root.rotation.y = Math.PI;
    unit.root.position.set(3, 0, -4);
    unit.recoilAnim = 0;

    pose.apply(unit, true, 0.5);
    assert.equal(unit.root.rotation.y, 0.5 * Math.PI);
    assert.deepEqual(unit.root.position.toArray(), [3, 0, -4]);
    pose.restore();
    assert.equal(unit.root.rotation.y, Math.PI);
    assert.equal(unit.rig.rotation.x, 0);

    unit.recoilAnim = 1;
    pose.apply(unit, true, 0.5);
    assert.equal(unit.root.rotation.y, Math.PI);
    pose.restore();
});

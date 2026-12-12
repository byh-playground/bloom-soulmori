import assert from 'node:assert/strict';
import test from 'node:test';
import { DASH_TURN_PHASE, dashDistanceAt } from '../src/raid/dash-motion.js';
import { sampleDashRoll } from '../src/raid/dash-roll.js';

test('dash front-loads distance and integrates to the same endpoint including the partial tick', () => {
    assert.equal(dashDistanceAt(-1), 0);
    assert.equal(dashDistanceAt(1.2), 1);
    const distance = 5.74;
    const duration = 280;
    let sum = 0;
    let last = 0;
    for (let tick = 1; tick <= 9; tick++) {
        const next = dashDistanceAt((tick * 1000) / 30 / duration);
        assert(next > last);
        sum += (next - last) * distance;
        last = next;
    }
    assert(Math.abs(sum - distance) < 1e-10);
    assert(dashDistanceAt(DASH_TURN_PHASE) > 0.65);
    const speedAt = (p) => (dashDistanceAt(p + 0.0001) - dashDistanceAt(p - 0.0001)) / 0.0002;
    assert(speedAt(0.56) < speedAt(0.2));
    assert(speedAt(0.72) > speedAt(0.62));
    assert(speedAt(0.84) > speedAt(0.72));
    assert(speedAt(0.84) < speedAt(0.2));
    assert(speedAt(0.98) < speedAt(0.84));
    assert(Math.abs(speedAt(0.84) - 0.86) < 1e-5);
    assert(1 - dashDistanceAt(0.9999) < 0.00004);
});

test('head reaches horizontal at braking onset; angular speed rises into the tuck and settles', () => {
    const sample = sampleDashRoll;
    assert.equal(sample(0).angle, 0);
    assert.equal(sample(DASH_TURN_PHASE).angle, Math.PI / 2);
    assert.equal(sample(DASH_TURN_PHASE).tuck, 0);
    assert(sample(0.76).tuck > 0.9);
    assert(sample(0.75).angle - sample(0.74).angle > 3 * (sample(0.38).angle - sample(0.37).angle));
    assert(sample(0.99).angle - sample(0.98).angle < sample(0.75).angle - sample(0.74).angle);
    assert.equal(sample(1).angle, 2 * Math.PI);
    assert.equal(sample(1).tuck, 0);
});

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
    assert(dashDistanceAt(DASH_TURN_PHASE) > 0.55);
    assert(dashDistanceAt(0.52) > 0.75);
    const step = (t) => dashDistanceAt(t + 0.001) - dashDistanceAt(t);
    assert(step(0.4) < step(0.2));
    assert(step(0.6) < step(0.4));
    assert(Math.abs(step(0.8) - step(0.6)) < 1e-12);
});

test('the approved roll crosses 90° at brake onset and keeps the 375° landing overshoot', () => {
    const ninety = Math.PI / 2;
    assert(sampleDashRoll(DASH_TURN_PHASE - 0.01).angle < ninety);
    assert(Math.abs(sampleDashRoll(DASH_TURN_PHASE).angle - ninety) < 1e-12);
    assert(sampleDashRoll(DASH_TURN_PHASE + 0.01).angle > ninety);
    assert(sampleDashRoll(0.67).tuck > 0.95);
    assert(Math.abs(sampleDashRoll(1).angle - (375 * Math.PI) / 180) < 1e-12);
    assert.equal(sampleDashRoll(1, true).angle, 2 * Math.PI);
});

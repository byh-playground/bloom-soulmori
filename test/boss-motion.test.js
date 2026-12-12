import assert from 'node:assert/strict';
import test from 'node:test';
import { Vector3 } from '../src/vendor/three/three.module.js';
import { createBossMotion } from '../src/raid/boss-motion.js';

function frame(tick, fields = {}) {
    return {
        tick,
        seconds: tick / 30,
        position: new Vector3(tick, 0, 0),
        stride: 0,
        yaw: 0,
        down: false,
        dead: false,
        phase2: false,
        kind: 'SLAM',
        id: 1,
        phase: 'WINDUP',
        t: 0,
        ...fields,
    };
}

test('presentation follows fractional ticks across phase boundaries without changing combat', () => {
    const history = createBossMotion();
    history.record(frame(1, { t: 0.9 }));
    history.record(frame(2, { phase: 'ACTIVE', yaw: Math.PI }));
    const mid = history.sample(1.5, 2);
    assert.equal(mid.phase, 'WINDUP');
    assert.equal(mid.t, 0.95);
    assert.equal(mid.yaw, 0.3);
    assert.equal(mid.position.x, 1.5);
    assert.equal(history.get(1).position.x, 1);
    assert.equal(history.sample(2, 2).phase, 'ACTIVE');
});

test('rollback replaces predicted poses and never samples a stale future', () => {
    const history = createBossMotion();
    for (let i = 0; i < 80; i++) history.record(frame(i));
    assert.equal(history.get(2), null);
    history.record(frame(78, { t: 0.4 }));
    assert.equal(history.sample(78.9, 78).t, 0.4);
    history.record(frame(79, { t: 0.6 }));
    assert.equal(history.sample(78.5, 79).t, 0.5);
});

test('stagger finishes the interrupted arm recovery over multiple ticks', () => {
    const history = createBossMotion();
    history.record(frame(0, { phase: 'RECOVER' }));
    for (let i = 1; i <= 6; i++)
        history.record(frame(i, { kind: undefined, phase: 'IDLE', down: true }));
    assert.equal(history.get(1).phase, 'RECOVER');
    assert.equal(history.get(1).t, 0.2);
    assert.equal(history.get(1).downAmount, 0.2);
    assert.equal(history.get(6).phase, 'IDLE');
    assert.equal(history.get(6).downAmount, 1);
});

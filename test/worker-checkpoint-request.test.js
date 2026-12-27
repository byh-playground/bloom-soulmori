import assert from 'node:assert/strict';
import test from 'node:test';
import { WorkerCheckpointRequest } from '../src/raid/worker-checkpoint-request.js';

test('a catch-up that skips across the requested boundary publishes the corrected exact state', () => {
    const request = new WorkerCheckpointRequest('probe', 8);
    let snapshots = 0;
    const live = { simTick: 7, seats: ['first'] };
    const world = {
        checkpoint() {
            snapshots++;
            return live;
        },
    };
    const online = {
        confirmedTick: 6,
        saveConfirmed() {
            assert.fail('Must use observed tick, not current anchor');
        },
    };
    request.observe(7, world);
    live.simTick = 8;
    request.observe(8, world);
    assert.equal(request.settle(online), null);
    request.restore(6, world);
    live.seats.push('late');
    request.observe(8, world);
    live.simTick = 12;
    live.seats.push('future');
    online.confirmedTick = 10;
    assert.deepEqual(request.settle(online), {
        type: 'checkpoint',
        id: 'probe',
        state: { simTick: 8, seats: ['first', 'late'] },
    });
    assert.equal(snapshots, 2);
});

test('a rewound, unobserved tick never masquerades as a confirmed checkpoint', () => {
    const request = new WorkerCheckpointRequest('probe', 8);
    assert.deepEqual(request.cancel(), { type: 'checkpoint', id: 'probe', state: null });
    request.observe(8, { checkpoint: () => ({ simTick: 8, predicted: true }) });
    request.restore(4, {});
    const online = { confirmedTick: 12, saveConfirmed: () => ({ simTick: 12 }) };
    assert.equal(request.settle(online).state, null);
    request.restore(8, { checkpoint: () => ({ simTick: 8, restored: true }) });
    assert.deepEqual(request.settle(online).state, { simTick: 8, restored: true });
});

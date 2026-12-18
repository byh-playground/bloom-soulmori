import assert from 'node:assert/strict';
import test from 'node:test';
import { createMeshAuthorityTiming } from '../src/raid/relay/mesh-authority-timing.js';
import { processAuthorityEdge, retryAuthorityEdge } from '../src/raid/raid-authority-edge.js';

test('bootstrap needs a matching authority sample; expired offers neither invent a tick nor block canonical frames', () => {
    let now = 0;
    const probes = [];
    const source = {
        observe: ({ tick }) => tick === 20,
        resolveTick: () => 24,
        readEstimate: () => ({ estimatedNextTick: 20.5 }),
    };
    const timing = createMeshAuthorityTiming({
        socket: { meshClock: true },
        group: { epoch: 7 },
        send: (message) => probes.push(message),
        makeClock: () => source,
        now: () => now,
    });
    timing.advance();
    assert.equal(timing.ready(), false);
    assert.equal(timing.resolveReservationTick({ localTick: 20, sealedThrough: 20 }), null);
    assert.deepEqual(probes, [{ type: 'ping', at: 0 }]);
    now = 28;
    assert.equal(timing.observe({ at: 0, authority: { epoch: 8, tick: 20 } }), false);
    assert.equal(timing.observe({ at: 0, authority: { epoch: 7, tick: 20 } }), true);
    assert.equal(timing.resolveReservationTick({ localTick: 20, sealedThrough: 20 }), 24);
    assert.equal(
        timing.resolvePredictionTarget({ nowMs: now, confirmedBoundary: 20, maxTargetTick: 25 }),
        25,
    );
    now = 829;
    assert.equal(timing.ready(), false);
    assert.equal(timing.resolveReservationTick({ localTick: 20, sealedThrough: 20 }), null);
    assert.equal(
        timing.resolvePredictionTarget({ nowMs: now, confirmedBoundary: 20, maxTargetTick: 30 }),
        null,
    );
    assert.deepEqual(timing.diagnostics().lastOffer, {
        requestedTick: null,
        localHead: 20,
        lastKnownSeal: 20,
        sampleAgeMs: 801,
    });
});

test('unsent one-shot edge retries once on recovery, preserves TTL, and never retries a sent edge', () => {
    const attempts = [];
    let ready = false;
    const session = {
        ready: true,
        connection: { authorityClockActive: true },
        submit: (payload) => {
            if (ready) attempts.push([...payload]);
            return ready;
        },
    };
    const state = {};
    const roll = Uint8Array.of(128, 128, 1);
    assert.equal(processAuthorityEdge(session, state, roll, true, 0), false);
    assert.ok(state.pendingAuthorityEdge);
    assert.equal(retryAuthorityEdge(session, state, 50), false);
    ready = true;
    assert.equal(retryAuthorityEdge(session, state, 90), true);
    assert.equal(retryAuthorityEdge(session, state, 91), false);
    assert.deepEqual(attempts, [[128, 128, 1]]);
    ready = false;
    processAuthorityEdge(session, state, roll, true, 100);
    ready = true;
    assert.equal(retryAuthorityEdge(session, state, 281), false);
    assert.equal(attempts.length, 1);
});

test('a valid slow authenticated probe is not replaced prematurely by the periodic cadence', () => {
    let now = 0;
    let sample;
    const probes = [];
    const timing = createMeshAuthorityTiming({
        socket: { meshClock: true },
        group: { epoch: 4 },
        send: (message) => probes.push(message),
        now: () => now,
        makeClock: () => ({
            observe: (value) => {
                sample = value;
                return true;
            },
        }),
    });
    timing.advance();
    now = 300;
    timing.advance();
    assert.deepEqual(probes, [{ type: 'ping', at: 0 }]);
    assert.equal(timing.observe({ at: 0, authority: { epoch: 4, tick: 7 } }), true);
    assert.deepEqual(sample, { epoch: 4, tick: 7, sentAtMs: 0, receivedAtMs: 300 });
    timing.advance();
    assert.deepEqual(probes, [
        { type: 'ping', at: 0 },
        { type: 'ping', at: 300 },
    ]);
    assert.equal(timing.observe({ at: 0, authority: { epoch: 4, tick: 7 } }), false);
});

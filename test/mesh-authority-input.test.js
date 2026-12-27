import assert from 'node:assert/strict';
import test from 'node:test';
import { MeshAuthorityTiming } from '../src/raid/relay/mesh-authority-timing.js';
import { RAID_MESH_CLOCK, RAID_RELAY_CLOCK } from '../src/raid/relay/relay-clock.js';
import { WorkerAuthorityInput } from '../src/raid/raid-authority-edge.js';

test('bootstrap needs a matching authority sample; expired offers neither invent a tick nor block canonical frames', () => {
    let now = 0;
    const probes = [];
    const source = {
        observe: ({ tick }) => tick === 20,
        resolveTick: () => 24,
        readEstimate: () => ({ estimatedNextTick: 20.5 }),
    };
    const timing = MeshAuthorityTiming.forSocket({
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
    const input = new WorkerAuthorityInput();
    const roll = Uint8Array.of(128, 128, 1);
    assert.equal(input.processAuthorityEdge(session, roll, true, 0), false);
    assert.equal(input.hasPendingEdge, true);
    assert.equal(input.retryAuthorityEdge(session, 50), false);
    ready = true;
    assert.equal(input.retryAuthorityEdge(session, 90), true);
    assert.equal(input.retryAuthorityEdge(session, 91), false);
    assert.deepEqual(attempts, [[128, 128, 1]]);
    ready = false;
    input.processAuthorityEdge(session, roll, true, 100);
    ready = true;
    assert.equal(input.retryAuthorityEdge(session, 281), false);
    assert.equal(attempts.length, 1);
});

test('a valid slow authenticated probe is not replaced prematurely by the periodic cadence', () => {
    let now = 0;
    let sample;
    const probes = [];
    const timing = MeshAuthorityTiming.forSocket({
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

test('only the Star pulse binds provisional forwarding; both clocks preserve due seals', () => {
    const calls = { starForward: 0, meshForward: 0, starSeal: 0, meshSeal: 0 };
    const starForward = () => calls.starForward++;
    const star = RAID_RELAY_CLOCK.createPulse({
        forwardInputs: starForward,
        sealTick: () => calls.starSeal++,
    });
    const mesh = RAID_MESH_CLOCK.createPulse({
        forwardInputs: () => calls.meshForward++,
        sealTick: () => calls.meshSeal++,
    });
    star(1);
    star(5);
    mesh(1);
    mesh(2);
    assert.deepEqual(calls, { starForward: 2, meshForward: 0, starSeal: 3, meshSeal: 3 });
});

test('generation and background changes discard private pending edges and send held neutral in order', () => {
    const input = new WorkerAuthorityInput();
    const attempts = [];
    let allow = false;
    const session = {
        ready: true,
        connection: { authorityClockActive: true },
        submit(bytes) {
            attempts.push([...bytes]);
            return allow;
        },
    };
    const held = Uint8Array.of(255, 128, 0),
        edge = Uint8Array.of(128, 128, 1);
    input.resetGeneration();
    input.handleControls(session, { generation: 0, held, edge });
    assert.equal(attempts.length, 0);
    input.handleControls(session, { generation: 1, held, edge });
    // Failed movement keeps the unsent edge from passing it.
    assert.deepEqual(attempts, [[255, 128, 0]]);
    assert.equal(input.hasPendingEdge, true);
    input.setHidden(session, true);
    assert.equal(input.hasPendingEdge, false);
    assert.deepEqual(attempts.at(-1), [128, 128, 0]);
    input.handleControls(session, { generation: 1, held, edge });
    assert.equal(attempts.length, 2);
    assert.equal(input.retryAuthorityEdge(session), false);
    allow = true;
    assert.equal(input.flushHeld(session), true);
    input.setHidden(session, false);
    assert.equal(input.resetGeneration(), 2);
    input.handleControls(session, { generation: 1, held, edge });
    assert.deepEqual(attempts.at(-1), [128, 128, 0]);
    input.handleControls(session, { generation: 2, held, edge });
    assert.deepEqual(attempts.slice(-2), [
        [255, 128, 0],
        [128, 128, 1],
    ]);
    assert.equal(input.hasPendingEdge, false);
});

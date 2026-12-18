import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRaidHostWorkerTransport } from '../src/raid/raid-host-worker-transport.js';
import { createRaidHostRecovery } from '../server/raid-host-recovery.js';

test('a late roster update cannot crash a healthy host with a seal already in flight', async () => {
    const sent = [];
    const state = {
        group: { id: 'raid', epoch: 0, hostKind: 'player', hostId: 'host', players: ['host'] },
        sequences: [],
        admissions: [],
        nextTick: 0,
        standbyId: null,
    };
    const transport = createRaidHostWorkerTransport({
        io: { emit() {} },
        playerId: 'host',
        send(packet) {
            sent.push(packet);
            return true;
        },
        onAuthority() {},
        onFault() {},
    });
    try {
        transport.assign(state);
        transport.pulse(100);
        transport.pulse(450);
        await Promise.resolve();

        const seal = sent.find(({ type }) => type === 'raid-host-commit');
        assert(seal, 'browser must have a pending seal before the admission');
        assert(seal.packet.toTick > 2);
        const next = { ...state, admissions: [{ playerId: 'joiner', tick: 2 }] };
        transport.assign(next);

        assert.equal(transport.assignment.admissions[0].tick, 2);
        assert.equal(seal.packet.commands.length, 0);
    } finally {
        transport.close();
    }
});

test('late admission retries a former epoch checkpoint before committing a seat', async () => {
    const group = { id: 'raid', epoch: 1, hostId: 'relay', hostKind: 'server' };
    const state = { group, baseTick: 0, nextTick: 205, admissions: [] };
    const sent = [];
    const controls = [];
    const stale = { id: 'old-request', deadline: 5000 };
    const peer = {
        id: 'new-player',
        activation: 0,
        sequenceBase: 4,
        socket: { readyState: 1, send: (text) => sent.push(JSON.parse(text)) },
        waiting: stale,
    };
    const recovery = createRaidHostRecovery(
        {
            createAuthority: () => ({
                state: async () => state,
                readCatchUp: async (tick) => ({
                    status: 'batch',
                    group: { ...group, epoch: tick < 200 ? 0 : 1 },
                }),
                async scheduleControl(epoch, control) {
                    assert.equal(epoch, 1);
                    controls.push(control);
                    return { status: 'scheduled', control };
                },
            }),
            createFailoverRoom: () => ({}),
        },
        {
            isCurrent: () => true,
            joinClosed: () => false,
            isEligible: () => true,
            broadcast() {},
            reject: assert.fail,
            onError: assert.fail,
            retryCheckpoint(target, pending) {
                assert.equal(target, peer);
                assert.equal(pending, stale);
                assert.deepEqual(controls, []);
                assert.deepEqual(sent, []);
                peer.waiting = { id: 'new-request', deadline: pending.deadline };
            },
        },
    );
    recovery.acceptSnapshot(peer, { tick: 199, snapshot: 'old' }, 18);
    await new Promise(setImmediate);
    assert.equal(peer.waiting.id, 'new-request');
    assert.equal(peer.admitted, undefined);
    recovery.acceptSnapshot(peer, { tick: 203, snapshot: 'fresh' }, 18);
    await new Promise(setImmediate);
    assert.equal(controls.length, 1);
    assert.equal(controls[0].type, 'join');
    assert.equal(controls[0].playerId, 'new-player');
    assert.equal(peer.admitted, true);
    assert.equal(peer.waiting, null);
    assert.equal(sent[0].type, 'start');
    assert.equal(sent[0].group.epoch, 1);
    assert.equal(sent[0].tick, 203);
});

test('a temporary commit reply retries the identical seal and then resumes sequencing', async () => {
    const sent = [];
    const group = { id: 'raid', epoch: 0, hostKind: 'player', hostId: 'host', players: ['host'] };
    const transport = createRaidHostWorkerTransport({
        io: { emit() {} },
        playerId: 'host',
        send(packet) {
            sent.push(packet);
            return true;
        },
        onAuthority() {},
        onFault() {},
    });
    const commits = () => sent.filter(({ type }) => type === 'raid-host-commit');
    const turn = () => new Promise(setImmediate);
    function reply({ id }, result) {
        transport.receive({ type: 'raid-host-reply', id, result });
    }
    try {
        transport.assign({ group, sequences: [], admissions: [], nextTick: 0 });
        const now = performance.now();
        transport.pulse(now);
        transport.pulse(now + 50);
        await turn();
        const [first] = commits();
        assert.equal(first.packet.toTick, 1);
        reply(first, { status: 'retry' });
        await turn();
        transport.pulse(performance.now() + 105);
        await turn();
        const retry = commits()[1];
        assert.notEqual(retry.id, first.id);
        assert.deepEqual(retry.packet, first.packet);
        reply(retry, {
            status: 'committed',
            receipt: { groupId: group.id, epoch: group.epoch, fromTick: 0, toTick: 1 },
        });
        await turn();
        transport.pulse(performance.now() + 155);
        await turn();
        assert.equal(commits()[2].packet.fromTick, 1);
    } finally {
        transport.close();
    }
});

test('the relay distinguishes thrown storage failure from a malformed proposal', async () => {
    const replies = [];
    const failures = [];
    const group = { id: 'raid', epoch: 0, hostKind: 'player', hostId: 'host', players: ['host'] };
    const recovery = createRaidHostRecovery(
        {
            createAuthority: () => ({
                commit(_peer, packet) {
                    if (packet.toTick <= packet.fromTick) throw new TypeError('Invalid batch');
                    return Promise.reject(new Error('Storage reset'));
                },
            }),
            createFailoverRoom: () => ({}),
        },
        {
            isEligible: () => true,
            isCurrent: () => true,
            onError: (error) => failures.push(error.message),
        },
    );
    const peer = {
        id: 'host',
        streaming: true,
        socket: { readyState: 1, send: (message) => replies.push(JSON.parse(message)) },
    };
    const send = (id, toTick) =>
        recovery.receive(peer, {
            type: 'raid-host-commit',
            id,
            packet: { fromTick: 0, toTick, commands: [] },
        });
    send(1, 1);
    send(2, 0);
    await new Promise(setImmediate);
    assert.deepEqual(
        replies.map(({ result }) => result.status),
        ['retry', 'invalid'],
    );
    assert.deepEqual(failures, ['Storage reset']);
});

test('retry publishes a durable seal once when only its post-commit read failed', async () => {
    const delivered = [];
    const failures = [];
    const group = { id: 'raid', epoch: 0, hostKind: 'player', hostId: 'host', players: ['host'] };
    let writes = 0;
    let reads = 0;
    const recovery = createRaidHostRecovery(
        {
            createAuthority: () => ({
                async commit(_peer, packet) {
                    const receipt = { fromTick: packet.fromTick, toTick: packet.toTick };
                    if (writes) return { status: 'committed', receipt };
                    writes += 1;
                    return { status: 'committed', receipt, record: { group, packet } };
                },
                async state() {
                    if (++reads === 1) throw new Error('Read failed after commit');
                    return { group, nextTick: 1 };
                },
            }),
            createFailoverRoom: () => ({}),
        },
        {
            isEligible: () => true,
            isCurrent: () => true,
            broadcast: (message) => delivered.push(message),
            onError: (error) => failures.push(error.message),
        },
    );
    const packet = { fromTick: 0, toTick: 1, commands: [] };
    await assert.rejects(recovery.commit('host', packet), /Read failed after commit/);
    assert.equal(delivered.length, 0);
    assert.equal((await recovery.commit('host', packet)).status, 'committed');
    assert.equal((await recovery.commit('host', packet)).status, 'committed');
    assert.deepEqual(
        delivered.map(({ record }) => record.packet),
        [packet],
    );
    assert.deepEqual(failures, ['Read failed after commit']);
    assert.equal(writes, 1);
});

test('Worker fallback republishes the saved range before another seal if its read fails', async () => {
    const delivered = [];
    const errors = [];
    const group = { id: 'raid', epoch: 1, hostKind: 'server', hostId: 'relay', players: [] };
    const state = { group, nextTick: 1 };
    let seals = 0;
    let reads = 0;
    const recovery = createRaidHostRecovery(
        {
            createAuthority: () => ({
                async state() {
                    return state;
                },
                async readCatchUp(tick) {
                    if (++reads === 1) throw Error('Read failed after fallback seal');
                    return {
                        status: 'batch',
                        group,
                        packet: { fromTick: tick, toTick: tick + 1, commands: [] },
                    };
                },
            }),
            createFailoverRoom: () => ({
                async reconcile() {
                    return state;
                },
                async sealDue() {
                    return { fromTick: seals++ };
                },
            }),
        },
        {
            broadcast: (message) => delivered.push(message),
            onError: (error) => errors.push(error.message),
        },
    );
    await assert.rejects(recovery.pulse(2), /Read failed after fallback seal/);
    assert.deepEqual(delivered, []);
    await recovery.pulse(2);
    assert.deepEqual(
        delivered.map(({ record }) => record.packet.fromTick),
        [0, 1],
    );
    assert.equal(seals, 2);
    assert.deepEqual(errors, ['Read failed after fallback seal']);
});

test('RTC repair returns a bounded contiguous journal plus the current control window', async () => {
    const group = { id: 'raid', hostId: 'host', hostKind: 'player', epoch: 0 };
    const state = { group, nextTick: 42, rtcGrantedThrough: 52, controlRevision: 3 };
    const reads = [];
    const recovery = createRaidHostRecovery(
        {
            createAuthority: () => ({
                open: async () => state,
                async readCatchUp(tick) {
                    reads.push(tick);
                    if (tick === 40)
                        return {
                            status: 'checkpoint-required',
                            checkpoint: { bytes: new Uint8Array(0) },
                        };
                    return {
                        status: 'batch',
                        group,
                        packet: { fromTick: tick, toTick: tick + 1, commands: [] },
                    };
                },
            }),
            createFailoverRoom: () => ({}),
        },
        { raidId: 'raid', onError: assert.fail },
    );
    await recovery.open('host');
    const result = await recovery.catchUp(2, true);
    assert.deepEqual(result.rtcWindow, state);
    assert.equal(result.packet.fromTick, 2);
    assert.deepEqual(
        result.following.map(({ packet }) => packet.fromTick),
        Array.from({ length: 15 }, (_, i) => i + 3),
    );
    assert.equal(reads.length, 16);
    const old = await recovery.catchUp(42);
    assert.equal(old.following, undefined);
    assert.equal((await recovery.catchUp(40, true)).status, 'checkpoint-required');
});

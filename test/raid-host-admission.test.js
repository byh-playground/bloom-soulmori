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

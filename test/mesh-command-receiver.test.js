import assert from 'node:assert/strict';
import test from 'node:test';
import {
    createRegionCommandInbox,
    encodeMeshCommandManifest,
    MeshCommandReceiver,
    createRegionInputReplica,
} from '../src/vendor/gamekit/multiplayer.js';
import { RAID_COMMAND_BYTES } from '../src/raid/network-settings.js';
import { RaidCommandBatch } from '../src/raid/simulation/participant.js';

const epoch = 7;
const group = {
    id: 'mesh-receiver-test',
    epoch,
    hostId: 'relay',
    hostKind: 'server',
    players: ['a', 'b'],
};
const directConnection = Symbol('authenticated player B');
const good = Uint8Array.of(128, 128, 1);
const wrong = Uint8Array.of(124, 124, 0);

function setup(requestExact) {
    const observed = [];
    const provisional = [];
    const replica = createRegionInputReplica({
        group,
        tick: 0,
        step: (frame) => observed.push(frame),
    });
    const inbox = createRegionCommandInbox({ replica });
    const adapter = new MeshCommandReceiver({
        payloadBytes: RAID_COMMAND_BYTES,
        validCommand: RaidCommandBatch.valid,
        epoch,
        startTick: 0,
        readBinding: (connection) =>
            connection === directConnection ? { epoch, playerIndex: 1, activeAt: 0 } : null,
        deliverProvisional: (input) => provisional.push(input),
        deliverCanonical: (data) => inbox.receive(data),
        requestExact,
    });
    return { replica, adapter, provisional, observed };
}
const command = { playerIndex: 1, sequence: 30_000_000_042, payload: good };
const manifest = (tick, rows) =>
    encodeMeshCommandManifest({ payloadBytes: RAID_COMMAND_BYTES, epoch, tick, rows });

test('authenticated direct bytes enter only speculative input; only the host provides GameKit sealing', async () => {
    const { replica, adapter, provisional, observed } = setup(() =>
        assert.fail('No repair needed'),
    );
    assert.equal(adapter.direct({}, { tick: 0, ...command }), false);
    assert.equal(adapter.direct(directConnection, { tick: 0, ...command, playerIndex: 0 }), true);
    assert.equal(provisional[0].playerIndex, 1);
    assert.equal(replica.sealedThrough, 0);
    await adapter.seal(await manifest(0, [command]));
    assert.equal(replica.sealedThrough, 1);
    replica.advance(1);
    assert.equal(observed[0].commands[0].playerId, 'b');
    assert.equal(observed[0].commands[0].sequence, command.sequence);
    assert.deepEqual(observed[0].commands[0].payload, good);
});

test('one recipient waits at the exact missing seal without blocking any other session', async () => {
    let resolve;
    const enrolled = [];
    const entered = Promise.withResolvers();
    const a = setup((tick) => {
        enrolled.push(tick);
        return new Promise((done) => {
            resolve = done;
            entered.resolve();
        });
    });
    const b = setup(() => assert.fail('Other recipient has exact bytes'));
    a.adapter.direct(directConnection, { tick: 0, ...command, payload: wrong });
    b.adapter.direct(directConnection, { tick: 0, ...command });
    const frame = await manifest(0, [command]);
    const waiting = a.adapter.seal(frame);
    const next = a.adapter.seal(await manifest(1, []));
    await b.adapter.seal(frame);
    await entered.promise;
    assert.deepEqual(enrolled, [0]);
    assert.equal(a.replica.sealedThrough, 0);
    assert.equal(b.replica.sealedThrough, 1);
    resolve([good]);
    assert.equal(await waiting, true);
    assert.equal(await next, true);
    assert.equal(a.replica.sealedThrough, 2);
});

test('unproven or discontinuous canonical material fails without advancing the original command inbox', async () => {
    const { adapter, replica } = setup(() => [wrong]);
    await assert.rejects(adapter.seal(await manifest(0, [command])), /repair failed/);
    assert.equal(await adapter.seal(await manifest(0, [])), false);
    assert.equal(replica.sealedThrough, 0);
    const fresh = setup(() => assert.fail('No repair for empty frame'));
    await assert.rejects(fresh.adapter.seal(await manifest(1, [])), /Noncontiguous/);
    assert.equal(fresh.replica.sealedThrough, 0);
});

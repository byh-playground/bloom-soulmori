import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createMemoryRegionHostAuthority } from '../src/vendor/gamekit/game-server.js';
import { RegionRtcConfirmation } from '../src/vendor/gamekit/multiplayer.js';
import { RaidRtcConfirmation } from '../src/raid/raid-rtc-confirmation.js';

test('raid RTC confirms two input ranges while Worker mirror requests remain unresolved', async () => {
    const players = ['host', 'warm', 'keeper', 'slow', 'guest'];
    const authority = createMemoryRegionHostAuthority({
        fallbackHostId: 'worker',
        clock: () => 100,
        leaseMs: 500,
        reserveGraceMs: 150,
    });
    await authority.open({ id: 'raid', hostId: 'host', players, tick: 8 });
    const grant = await authority.grantRtcControlWindow('host', 0, 18, players);
    const peers = new Map();
    const requests = [];
    const applied = [];
    const queue = [];
    for (const id of players.slice(1)) {
        const peer = new RegionRtcConfirmation({
            playerId: id,
            send: (to, bytes) => queue.push({ from: id, to, bytes }),
            publish: ({ packet }) => applied.push([id, packet.toTick]),
        });
        peer.adopt(grant);
        peers.set(id, peer);
    }
    const host = new RaidRtcConfirmation({
        playerId: 'host',
        request(type, fields) {
            requests.push({ type, fields });
            return new Promise(() => {});
        },
        send: assert.fail,
        peerIds: () => players.slice(1),
        sendPeer: (to, bytes) => queue.push({ from: 'host', to, bytes }),
        publish: ({ packet }) => applied.push(['host', packet.toTick]),
    });
    host.assign(grant);
    async function drain() {
        while (queue.length > 0) {
            const { from, to, bytes } = queue.shift();
            if (to === 'slow') continue;
            await (to === 'host' ? host : peers.get(to)).receive(from, bytes);
        }
    }
    try {
        for (let tick = 8; tick < 10; tick++) {
            const ack = host.commit({
                version: 1,
                groupId: 'raid',
                epoch: 0,
                fromTick: tick,
                toTick: tick + 1,
                commands: [
                    { tick, playerId: 'host', sequence: tick, payload: Uint8Array.of(128, 128, 1) },
                ],
            });
            const deadline = performance.now() + 500;
            while (!queue.length && performance.now() < deadline) await new Promise(setImmediate);
            assert(queue.length > 0, 'RTC proposal did not send');
            await drain();
            host.pulse({ confirmedNextTick: tick }, performance.now());
            assert.equal((await ack).receipt.toTick, tick + 1);
            await drain();
        }
        assert.equal((await authority.state()).nextTick, 8);
        assert.deepEqual(
            requests.map(({ type }) => type),
            ['raid-host-rtc-mirror', 'raid-host-rtc-mirror'],
        );
        for (const id of ['host', 'warm', 'keeper', 'guest']) {
            assert.deepEqual(
                applied.filter(([player]) => player === id).map(([, tick]) => tick),
                [9, 10],
            );
        }
    } finally {
        host.close();
    }
});

test('an authenticated old-room freeze pauses RTC before a new assignment', async () => {
    const players = ['host', 'warm', 'guest'];
    const authority = createMemoryRegionHostAuthority({
        fallbackHostId: 'worker',
        clock: () => 100,
        leaseMs: 500,
        reserveGraceMs: 150,
    });
    await authority.open({ id: 'raid', hostId: 'host', players, tick: 8 });
    const grant = await authority.grantRtcControlWindow('host', 0, 18, players);
    const reported = [];
    const local = new RaidRtcConfirmation({
        playerId: 'host',
        request: assert.fail,
        peerIds: () => players.slice(1),
        sendPeer() {},
        send: (packet) => reported.push(packet),
        publish: assert.fail,
    });
    local.assign(grant);
    const packet = { version: 1, groupId: 'raid', epoch: 0, fromTick: 8, toTick: 9, commands: [] };
    const pending = local.commit(packet);
    const message = {
        roomId: 'raid',
        epoch: 0,
        nonce: 'test',
        anchorTick: 8,
        throughTick: 18,
        voters: players,
    };
    assert.equal(local.freeze({ ...message, epoch: 1 }), false);
    assert.equal(local.freeze(message), true);
    assert.equal(local.freeze(message), false);
    assert.equal(local.target(8, 10), 8);
    assert.deepEqual(await pending, { status: 'fenced' });
    assert.deepEqual(reported, [
        {
            type: 'raid-host-rtc-report',
            roomId: 'raid',
            epoch: 0,
            nonce: 'test',
            observedNextTick: 8,
            ranges: [],
        },
    ]);
});

test('RTC startup never pauses a healthy direct writer while the relay is still waiting on peer readiness', async () => {
    const requests = [];
    const roster = ['host', 'warm', 'other'];
    const direct = new RaidRtcConfirmation({
        playerId: 'host',
        request(type) {
            return new Promise((resolve) => requests.push({ type, resolve }));
        },
        send: assert.fail,
        peerIds: () => roster.slice(1),
        sendPeer: assert.fail,
        publish: assert.fail,
    });
    direct.assign({
        group: { id: 'raid', epoch: 2, hostId: 'host', hostKind: 'player', players: roster },
        nextTick: 4,
    });
    const running = { confirmedNextTick: 4, hasPendingSeal: false };
    const now = performance.now();
    direct.pulse(running, now);
    assert.deepEqual(requests, []);
    assert.equal(direct.target(4, 5), 5);
    assert.equal(direct.ready({ roomId: 'raid', epoch: 1 }), false);
    assert.equal(direct.ready({ roomId: 'raid', epoch: 2 }), true);
    direct.pulse(running, now);
    assert.equal(requests[0].type, 'raid-host-rtc-window');
    assert.equal(direct.target(4, 5), 4);
    requests[0].resolve({ status: 'waiting' });
    await new Promise(setImmediate);
    direct.pulse(running, performance.now() + 260);
    assert.equal(requests.length, 1, 'a waiting round-trip cannot immediately gate the next tick');
    assert.equal(direct.target(4, 5), 5);
    direct.close();
});

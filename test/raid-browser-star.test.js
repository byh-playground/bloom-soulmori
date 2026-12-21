import assert from 'node:assert/strict';
import { setTimeout } from 'node:timers/promises';
import test from 'node:test';
import { createRaidConnection } from '../src/raid/online-client.js';
import { createBrowserRaidRelay } from '../src/raid/relay/browser-raid-relay.js';
import { RtcRelaySocket } from '../src/vendor/gamekit/transport.js';
import { RAID_CHANNELS } from '../src/raid/network-settings.js';

class OrderedChannel extends EventTarget {
    ordered = true;
    maxRetransmits = null;
    maxPacketLifeTime = null;
    readyState = 'open';
    bufferedAmount = 0;

    send(bytes) {
        const copy = Uint8Array.from(bytes).buffer;
        queueMicrotask(() => this.peer.dispatchEvent(new MessageEvent('message', { data: copy })));
    }

    close() {
        if (this.readyState === 'closed') return;
        this.readyState = 'closed';
        this.dispatchEvent(new Event('close'));
        queueMicrotask(() => this.peer.close());
    }

    static pair() {
        const a = new OrderedChannel();
        const b = new OrderedChannel();
        a.peer = b;
        b.peer = a;
        return [a, b];
    }
}

async function until(read, reason) {
    for (let i = 0; i < 200; i++) {
        const result = read();
        if (result) return result;
        await setTimeout(10);
    }
    assert.fail('Browser-owned raid did not advance: ' + reason);
}

test('browser-owned room uses the production client and seals even without inputs', async () => {
    let allowed = true;
    const relay = createBrowserRaidRelay({
        groupId: 'browser-room',
        epoch: 1,
        permit: () => allowed,
    });
    const clients = [];
    const timers = [];
    function join() {
        let group, owner, epoch;
        const inputs = [];
        const connection = createRaidConnection({
            healthUrl: 'https://example.invalid/health',
            tier: 1,
            meta: {},
            openSocket() {
                const [owner, client] = OrderedChannel.pair();
                const socket = new RtcRelaySocket(client, RAID_CHANNELS.snapshotBytes);
                queueMicrotask(() => {
                    const request = { type: 'raid-star-seat', epoch: 1, id: 1, kind: 'reserve' };
                    assert.equal(relay.seatRequest({ ...request, epoch: 0 }), null);
                    const admission = relay.seatRequest(request);
                    relay.connect(owner, { ...admission.value, channel: 'test' });
                });
                return socket;
            },
            onWelcome() {},
            onStart(message) {
                group = message.group.id;
                owner = message.group.hostId;
                epoch = message.group.epoch;
            },
            onRestore() {},
            onTick(commands, { tick }) {
                if (commands.length) inputs.push({ tick, commands });
            },
            onCheckpoint: () => ({ raid: { status: 'playing' }, pad: 'x'.repeat(32_000) }),
            onState() {},
        });
        clients.push(connection);
        timers.push(setInterval(() => connection.advance(performance.now()), 10));
        return {
            connection,
            inputs,
            get owner() {
                return owner;
            },
            get epoch() {
                return epoch;
            },
            get group() {
                return group;
            },
        };
    }
    try {
        const first = join();
        await first.connection.connect();
        const initial = first.connection.confirmedTick;
        await until(() => first.connection.confirmedTick >= initial + 3, 'quiet seal');
        const second = join();
        await second.connection.connect();
        assert.equal(first.group, second.group);
        assert.equal(first.group, 'browser-room');
        assert.equal(first.owner, 'relay');
        assert.equal(second.epoch, 1);
        assert.equal(relay.occupancy().playing, 2);
        assert.equal(first.connection.submit(Uint8Array.of(128, 128, 1)), true);
        const fromFirst = await until(() =>
            first.inputs.find((entry) =>
                entry.commands.some((command) => command.playerId === first.connection.playerId),
            ),
        );
        await until(
            () => first.connection.confirmedTick > fromFirst.tick,
            'first canonical boundary',
        );
        const fromSecond = await until(() =>
            second.inputs.find((entry) => entry.tick === fromFirst.tick),
        );
        await until(
            () => second.connection.confirmedTick > fromFirst.tick,
            'second canonical boundary',
        );
        assert.deepEqual(fromFirst, fromSecond);
        allowed = false;
        await until(() => first.connection.lastClose?.code === 1012, 'owner epoch fenced');
        assert.equal(relay.reserve(), null);
    } finally {
        for (const timer of timers) clearInterval(timer);
        for (const client of clients) client.close();
        relay.close();
    }
});

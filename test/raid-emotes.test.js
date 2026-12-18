import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createRaidRelay } from '../src/raid/relay/relay-core.js';
import { startLocalRelay } from '../server/local.js';
import { RAID_COMPATIBILITY } from '../src/raid/network-settings.js';
import { createRaidConnection } from '../src/raid/online-client.js';
import { createEmotes } from '../src/vendor/gamekit/emotes.js';

function packets() {
    const output = [];
    const session = createEmotes({
        localId: 'me',
        players: ['me'],
        cooldownMs: 0,
        send: (bytes) => output.push(bytes),
        onShow() {},
    });
    for (const id of [1, 2, 3, 4, 5]) assert.ok(session.play(id));
    session.destroy();
    return output;
}

class Socket extends EventTarget {
    readyState = 1;
    bufferedAmount = 0;
    messages = [];
    send(data) {
        if (typeof data === 'string') this.messages.push(JSON.parse(data));
    }
    receive(message) {
        this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(message) }));
    }
    close() {
        this.readyState = 3;
        this.dispatchEvent(new Event('close'));
    }
    get reactions() {
        return this.messages.filter((msg) => msg.type === 'emote');
    }
}

test('emotes authenticate the socket, filter frames, and preserve order and cooldown across reconnects', () => {
    let now = 0;
    const relay = createRaidRelay({ now: () => now });
    function connect(donor, ticket) {
        const socket = new Socket();
        relay.connect(socket, ticket ? { ticket, resume: true } : relay.reserve());
        socket.receive({ type: 'hello', ...RAID_COMPATIBILITY, meta: {} });
        if (donor) {
            const { id } = donor.messages.findLast((m) => m.type === 'checkpoint-request');
            donor.receive({ type: 'checkpoint', id, tick: 0, snapshot: '{}' });
        }
        return socket;
    }
    const a = connect();
    const b = connect(a);
    const slow = connect(a);
    const { playerId, ticket } = b.messages[0];
    const [one, two, three, four, five] = packets().map((bytes) => [...bytes]);
    const emit = (socket, packet) =>
        socket.receive({ type: 'emote', packet, senderId: a.messages[0].playerId });
    emit(b, one);
    assert.equal(a.reactions.length, 0, 'seat is not active yet');
    relay.pulse(12);
    for (const malformed of [
        null,
        {},
        one.slice(1),
        [...one, 0],
        one.with(0, 0),
        one.with(2, 1),
        one.with(3, 6),
        one.with(3, 257),
        one.with(3, 1.5),
        one.with(7, 1),
        one.with(11, 0),
    ])
        emit(b, malformed);
    assert.equal(a.reactions.length, 0);
    slow.bufferedAmount = 100000;
    emit(b, one);
    assert.deepEqual(a.reactions, [{ type: 'emote', senderId: playerId, packet: one }]);
    assert.equal(b.reactions.length, 0);
    assert.equal(slow.reactions.length, 0);
    slow.bufferedAmount = 0;
    now = 499;
    emit(b, two);
    now = 500;
    emit(b, two);
    emit(b, one);
    emit(b, four);
    assert.deepEqual(
        a.reactions.map((m) => m.packet),
        [one, four.with(11, 2)],
    );
    assert.equal(slow.reactions.length, 1);
    now = 1000;
    emit(b, three);
    emit(b, five);
    assert.deepEqual(a.reactions.at(-1).packet, five.with(11, 3));
    b.close();
    const resumed = connect(a, ticket);
    relay.pulse(12);
    emit(resumed, one);
    assert.equal(a.reactions.length, 3);
    now = 1500;
    emit(resumed, two);
    assert.deepEqual(a.reactions.at(-1), {
        type: 'emote',
        senderId: playerId,
        packet: two.with(11, 4),
    });
    now = 2000;
    a.receive({ type: 'finished' });
    emit(resumed, three);
    assert.equal(a.reactions.length, 4);
    relay.close();
});

test('real raid sockets deliver default reactions outside the combat input stream', async () => {
    // The channel suite occupies all six tiers in parallel. Use an isolated
    // endpoint for this two-seat test so ending its raid cannot evict a probe.
    const server = process.env.SOULMORI_EMOTE_TEST_URL
        ? { url: process.env.SOULMORI_EMOTE_TEST_URL.replace(/\/$/, '') }
        : await startLocalRelay({ port: 0 });
    const original = globalThis.document;
    globalThis.document = new EventTarget();
    const connections = [];
    let commands = 0;
    const received = [];
    function client() {
        const conn = createRaidConnection({
            healthUrl: server.url + '/health',
            tier: 6,
            meta: {},
            onWelcome() {},
            onStart() {},
            onState() {},
            onCheckpoint: () => ({}),
            onRestore() {},
            onTick(batch) {
                commands += batch.length;
            },
            onEmote(sender, packet) {
                received.push({ receiver: conn.playerId, sender, packet });
            },
        });
        connections.push(conn);
        return conn;
    }
    const timer = setInterval(() => {
        for (const conn of connections) conn.advance(performance.now());
    }, 10);
    try {
        const [one] = packets();
        const a = client();
        assert.equal(a.sendEmote(one), false);
        await a.connect();
        const b = client();
        await b.connect();
        const start = a.confirmedTick;
        assert.equal(b.sendEmote(one.subarray(1)), false);
        assert.equal(b.sendEmote(one.with(3, 6)), false);
        assert.equal(b.sendEmote(one.with(4, 1)), false);
        assert.ok(b.sendEmote(one));
        const deadline = Date.now() + 3000;
        while (Date.now() < deadline && (!received.length || a.confirmedTick < start + 3))
            await delay(10);
        assert.deepEqual(received, [{ receiver: a.playerId, sender: b.playerId, packet: one }]);
        assert.equal(commands, 0);
        assert.ok(a.confirmedTick > start);
        b.close();
        assert.equal(b.sendEmote(one), false);
    } finally {
        clearInterval(timer);
        for (const conn of connections) conn.close();
        await server.close?.();
        if (original === undefined) delete globalThis.document;
        else globalThis.document = original;
    }
});

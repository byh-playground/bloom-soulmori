import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { startLocalRelay } from '../server/local.js';
import { RaidRelayRoom } from '../src/raid/relay/relay-core.js';
import { RAID_RELAY_CLOCK } from '../src/raid/relay/relay-clock.js';
import { RaidConnection } from '../src/raid/online-client.js';
import {
    RAID_CHANNELS,
    RAID_COMPATIBILITY,
    RAID_LIMIT_MS,
    RAID_LOOT_GRACE_MS,
    RAID_COMBAT_TPS,
    RAID_JOIN_LEAD_TICKS,
} from '../src/raid/network-settings.js';
import { CHANNEL_JOIN_CLOSE_CODES } from '../src/vendor/gamekit/transport.js';

const hello = { type: 'hello', ...RAID_COMPATIBILITY, meta: {} };

async function match(t, tier) {
    const server = process.env.SOULMORI_WORKER_TEST_URL
        ? { url: process.env.SOULMORI_WORKER_TEST_URL.replace(/\/$/, '') }
        : await startLocalRelay({ port: 0 });
    const sockets = [];
    t.after(async () => {
        for (const socket of sockets) socket.close();
        await server.close?.();
    });
    async function join(previous = '') {
        const url = new URL(server.url.replace(/^http/, 'ws') + '/multiplayer');
        url.searchParams.set('tier', tier);
        if (previous) url.searchParams.set('previous', previous);
        const socket = new WebSocket(url);
        sockets.push(socket);
        const send = (message) => socket.send(JSON.stringify(message));
        let channel;
        let donor;
        const start = await new Promise((resolve, reject) => {
            const timeout = setTimeout(() => reject(Error('No start')), 5000);
            socket.addEventListener('message', ({ data }) => {
                if (typeof data !== 'string') return;
                const message = JSON.parse(data);
                if (message.type === 'welcome') {
                    channel = message.channel;
                    send(hello);
                } else if (message.type === 'checkpoint-request') {
                    if (donor) donor();
                    else send({ type: 'checkpoint', id: message.id, tick: 0, snapshot: '{}' });
                } else if (message.type === 'start') {
                    clearTimeout(timeout);
                    resolve(message);
                }
            });
        });
        return {
            channel,
            start,
            send,
            onRequest(fn) {
                donor = fn;
            },
            async leave() {
                const closed = once(socket, 'close', { signal: AbortSignal.timeout(3000) });
                send({ type: 'leave' });
                await closed;
            },
        };
    }
    return { server, join };
}

test('a fuller running raid wins over a less occupied or recycled lower slot', async (t) => {
    const { join } = await match(t, 3);
    const lower = await join();
    const higher = await join(lower.channel);
    assert.notEqual(lower.channel, higher.channel);
    const teammate = await join(lower.channel);
    assert.equal(teammate.start.group.id, higher.start.group.id);
    const packed = await join();
    assert.equal(packed.start.group.id, higher.start.group.id);
    await lower.leave();
    const late = await join();
    assert.equal(late.start.group.id, higher.start.group.id);
    assert.ok(late.start.snapshot);
    higher.onRequest(() => higher.send({ type: 'leave' }));
    const replacementDonor = await join();
    assert.equal(replacementDonor.start.group.id, higher.start.group.id);
    assert.ok(replacementDonor.start.snapshot);
});

test('a round closing during admission automatically rematches a fresh ticket', async (t) => {
    const { server, join } = await match(t, 4);
    const host = await join();
    host.onRequest(() => host.send({ type: 'finished' }));
    const originalDocument = globalThis.document;
    globalThis.document = new EventTarget();
    const welcomes = [];
    let group;
    const connection = new RaidConnection({
        healthUrl: server.url + '/health',
        tier: 4,
        meta: {},
        onWelcome: (id) => welcomes.push(id),
        onStart: (message) => {
            group = message.group.id;
        },
        onTick() {},
        onRestore() {},
        onCheckpoint: () => ({}),
        onState() {},
    });
    const timer = setInterval(() => connection.advance(performance.now()), 10);
    try {
        await connection.connect();
        assert.equal(welcomes.length, 2);
        assert.notEqual(group, host.start.group.id);
        assert.ok(connection.ready);
        const projected = { ...connection };
        assert.equal(projected.ready, true);
        assert.equal(projected.playerId, welcomes.at(-1));
        assert.equal(projected.tick, connection.tick);
        assert.equal(projected.confirmedTick, connection.confirmedTick);
    } finally {
        clearInterval(timer);
        connection.close();
        if (originalDocument === undefined) delete globalThis.document;
        else globalThis.document = originalDocument;
    }
});

test('terminal replay before activation skips settlement and requests another round exactly once', async (t) => {
    const { server, join } = await match(t, 5);
    await join();
    const originalDocument = globalThis.document;
    globalThis.document = new EventTarget();
    let missed = 0;
    let boundaries = 0;
    let raid = { status: 'playing', finishedAt: null };
    const connection = new RaidConnection({
        healthUrl: server.url + '/health',
        tier: 5,
        meta: {},
        onWelcome() {},
        onStart() {},
        onCheckpoint: () => ({ raid }),
        onRestore(snapshot) {
            raid = snapshot.raid;
        },
        onTick(_, { tick }) {
            if (tick === 0) raid = { status: 'cleared', finishedAt: tick };
        },
        onConfirmedBoundary() {
            boundaries++;
        },
        onMissedRound() {
            missed++;
        },
        onState() {},
    });
    const timer = setInterval(() => connection.advance(performance.now()), 10);
    try {
        await connection.connect();
        assert.equal(missed, 1);
        assert.equal(boundaries, 0);
        assert.ok(connection.connection.ended);
        assert.equal(connection.ready, false);
    } finally {
        clearInterval(timer);
        connection.close();
        if (originalDocument === undefined) delete globalThis.document;
        else globalThis.document = originalDocument;
    }
});

class Seat extends EventTarget {
    readyState = 1;
    sent = [];
    send(data) {
        if (typeof data === 'string') this.sent.push(JSON.parse(data));
    }
    close(code) {
        this.readyState = 3;
        this.code = code;
        this.dispatchEvent(new Event('close'));
    }
    receive(data) {
        this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(data) }));
    }
}

test('the ten-minute boundary closes admission and drains after the loot buffer', () => {
    let now = 0;
    const relay = new RaidRelayRoom({ now: () => now });
    const first = new Seat();
    const pending = new Seat();
    relay.connect(first, relay.reserve());
    first.receive(hello);
    relay.connect(pending, relay.reserve());
    pending.receive(hello);
    const responseTicks = (RAID_LIMIT_MS * RAID_RELAY_CLOCK.inputRelayHz) / 1000;
    const leadPulses = (RAID_JOIN_LEAD_TICKS * RAID_RELAY_CLOCK.inputRelayHz) / RAID_COMBAT_TPS;
    relay.pulse(responseTicks - leadPulses);
    assert.equal(relay.reserve(), null);
    relay.pulse(leadPulses);
    assert.equal(relay.reserve(), null);
    relay.pulse((RAID_LOOT_GRACE_MS * RAID_RELAY_CLOCK.inputRelayHz) / 1000);
    relay.pulse();
    assert.equal(pending.code, CHANNEL_JOIN_CLOSE_CODES.retryLater);
    assert.equal(
        pending.sent.some((m) => m.type === 'start'),
        false,
    );
    assert.equal(relay.reserve(), null);
    now += RAID_CHANNELS.reconnectMs;
    relay.pulse();
    assert.equal(first.code, 1000);
    assert.deepEqual(relay.occupancy(), { playing: 0, occupied: 0 });
    assert.ok(relay.reserve({ emptyBattle: true }));
    relay.close();
});

test('last donor disconnect invalidates old tickets and pending starts immediately', () => {
    const relay = new RaidRelayRoom();
    const first = new Seat();
    const pending = new Seat();
    const seat = relay.reserve();
    relay.connect(first, seat);
    first.receive(hello);
    relay.connect(pending, relay.reserve());
    pending.receive(hello);
    first.close(1000);
    assert.equal(pending.code, CHANNEL_JOIN_CLOSE_CODES.retryLater);
    assert.equal(relay.occupancy().occupied, 0);
    const resume = new Seat();
    relay.connect(resume, { ...seat, resume: true });
    assert.equal(resume.code, CHANNEL_JOIN_CLOSE_CODES.invalidSession);
    relay.close();
});

test('expired offline seats leave a running room and cannot rejoin on the same ticket', () => {
    let now = 0;
    const relay = new RaidRelayRoom({ now: () => now });
    const donor = new Seat();
    relay.connect(donor, relay.reserve());
    donor.receive(hello);
    const guest = new Seat();
    const seat = relay.reserve();
    relay.connect(guest, seat);
    guest.receive(hello);
    const request = donor.sent.find((m) => m.type === 'checkpoint-request');
    donor.receive({ type: 'checkpoint', id: request.id, tick: 0, snapshot: '{}' });
    const id = guest.sent.find((m) => m.type === 'welcome').playerId;
    relay.pulse(12);
    guest.close(1000);
    assert.deepEqual(relay.occupancy(), { playing: 1, occupied: 2 });
    now += RAID_CHANNELS.reconnectMs;
    relay.pulse();
    assert.deepEqual(relay.occupancy(), { playing: 1, occupied: 1 });
    const events = donor.sent
        .filter((m) => m.type === 'membership' && m.event.playerId === id)
        .map((m) => m.event.type);
    assert.deepEqual(events, ['join', 'offline', 'leave']);
    const stale = new Seat();
    relay.connect(stale, { ...seat, resume: true });
    assert.equal(stale.code, CHANNEL_JOIN_CLOSE_CODES.invalidSession);
    assert.ok(relay.reserve({ playingOnly: true }));
    relay.close();
});

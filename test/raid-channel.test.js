import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { startLocalRelay } from '../server/local.js';
import { createRaidConnection } from '../src/raid/online-client.js';
import { CHANNEL_JOIN_CLOSE_CODES } from '../src/vendor/gamekit/transport.js';
import {
    RAID_NETWORK_SETTINGS,
    RAID_COMPATIBILITY,
    RAID_VERSION_MISMATCH,
} from '../src/raid/network-settings.js';
import { RaidEntryProbe } from '../src/raid/entry.js';
import { VERSION } from '../src/version.js';

const workerEndpoint = process.env.SOULMORI_WORKER_TEST_URL;

async function relayForTest() {
    return workerEndpoint
        ? { url: workerEndpoint.replace(/\/$/, ''), close: async () => {} }
        : startLocalRelay({ port: 0 });
}

async function until(condition, message, timeout = 10000) {
    const end = Date.now() + timeout;
    while (!condition() && Date.now() < end) await delay(10);
    assert(condition(), message);
}

test('online entry rejects stale and missing game versions at health and WebSocket admission', async () => {
    const server = await relayForTest();
    try {
        const mismatches = new Set([
            '0.0.0',
            '0.3.2',
            '0.4.0',
            '0.4.1',
            '0.4.2',
            '0.4.4',
            undefined,
            VERSION,
        ]);
        mismatches.delete(RAID_COMPATIBILITY.version);
        for (const version of mismatches) {
            const compatibility = { ...RAID_COMPATIBILITY, version };
            await assert.rejects(
                RaidEntryProbe.check({
                    healthUrl: server.url + '/health',
                    fetchImpl: async () => Response.json({ ...compatibility, available: false }),
                }),
                { message: RAID_VERSION_MISMATCH },
            );

            const socket = new WebSocket(server.url.replace(/^http/, 'ws') + '/multiplayer?tier=6');
            try {
                const [event] = await once(socket, 'message', {
                    signal: AbortSignal.timeout(5000),
                });
                const welcome = JSON.parse(event.data);
                assert.equal(welcome.type, 'welcome');
                assert.equal(welcome.version, RAID_COMPATIBILITY.version);
                const closed = once(socket, 'close', { signal: AbortSignal.timeout(5000) });
                const received = [];
                socket.addEventListener('message', (message) => received.push(message.data));
                socket.send(JSON.stringify({ type: 'hello', ...compatibility, meta: {} }));
                const [closeEvent] = await closed;
                assert.equal(closeEvent.code, CHANNEL_JOIN_CLOSE_CODES.versionMismatch);
                assert.deepEqual(received, []);
            } finally {
                socket.close();
            }
        }
    } finally {
        await server.close();
    }
});

test('native WebSocket without a document: late admission, confirmed commands, recovery and leave', async () => {
    const server = await relayForTest();
    assert.equal(globalThis.document, undefined);
    const clients = [];
    let timer;
    function client(visibility) {
        let players = {};
        let status;
        let id;
        let ticks = 0;
        let restoredFrom = null;
        const savedTicks = [];
        let predicted = false;
        let replay = false;
        let repairs = 0;
        const conn = createRaidConnection({
            healthUrl: server.url + '/health',
            visibility,
            tier: 1,
            meta: { loadout: {}, guest: { nickname: 'Guest' } },
            onWelcome(value) {
                id = value;
            },
            onStart(message) {
                if (message.snapshot) {
                    const snapshot = JSON.parse(message.snapshot);
                    restoredFrom = message.tick;
                    assert.equal(snapshot.ticks, message.tick);
                    players = snapshot.players;
                    ticks = snapshot.ticks;
                } else {
                    players = {};
                    ticks = 0;
                }
            },
            onCheckpoint: () => {
                savedTicks.push({
                    tick: ticks,
                    predicted,
                    replay,
                    repairs: replay ? ++repairs : 0,
                });
                return { players, ticks };
            },
            onRestore(snapshot) {
                repairs = 0;
                players = snapshot.players;
                ticks = snapshot.ticks;
            },
            onTick(commands, frame) {
                const { membership } = frame;
                predicted = frame.predicted;
                replay = frame.resimulating;
                for (const event of membership) {
                    if (event.type === 'join')
                        players[event.playerId] = { move: 0, dash: 0, online: true };
                    else if (event.type === 'leave') delete players[event.playerId];
                    else if (players[event.playerId]) {
                        players[event.playerId].online = event.type === 'online';
                        players[event.playerId].move = 0;
                    }
                }
                for (const command of commands) {
                    const body = players[command.playerId];
                    if (!body?.online) continue;
                    if (command.payload[2]) body.dash++;
                    else body.move = command.payload[0];
                }
                ticks++;
            },
            onState(value) {
                status = value;
            },
        });
        const record = {
            conn,
            get restoredFrom() {
                return restoredFrom;
            },
            savedTicks,
            get id() {
                return id;
            },
            get players() {
                return conn.ready ? conn.saveConfirmed().players : players;
            },
            get status() {
                return status;
            },
        };
        clients.push(record);
        return record;
    }
    try {
        timer = setInterval(() => {
            for (const item of clients) item.conn.advance(performance.now());
        }, 10);
        assert.equal(
            (await RaidEntryProbe.check({ healthUrl: server.url + '/health' })).mode,
            'online',
        );
        const a = client();
        await a.conn.connect();
        assert(a.conn.ready);
        const firstTick = a.conn.tick;
        // A late join and repeated reads must use the same confirmed state as local rollback.
        assert(a.conn.submit(Uint8Array.of(128, 128, 1)));
        await until(() => a.conn.confirmedTick >= 32, 'confirm at least one second of inputs');
        const beforeJoin = a.conn.confirmedTick;
        const interval = a.conn.controller.settings.rollback.confirmedSnapshotIntervalTicks;
        const captured = a.savedTicks.length;
        const sharedTick = a.conn.saveConfirmed().ticks;
        assert(sharedTick > 0 && sharedTick <= beforeJoin);
        assert.equal(sharedTick % interval, 0);
        assert.equal(a.conn.saveConfirmed().ticks, sharedTick);
        assert.equal(a.savedTicks.length, captured);
        const visibility = Object.assign(new EventTarget(), { hidden: false });
        const b = client(visibility);
        await b.conn.connect();
        assert(Number.isSafeInteger(b.restoredFrom) && b.restoredFrom >= sharedTick);
        assert.equal(b.restoredFrom % interval, 0);
        assert.equal(b.players[a.id].dash, 1);
        await until(() => Object.keys(a.players).length === 2, 'live admission');
        assert(a.conn.tick > firstTick);
        assert(a.conn.submit(Uint8Array.of(255, 128, 0)));
        assert(b.conn.submit(Uint8Array.of(128, 128, 1)));
        await until(
            // The two sockets may be at different confirmed prefixes until both see both inputs.
            () =>
                [a, b].every(
                    (client) =>
                        client.players[b.id]?.dash === 1 && client.players[a.id]?.move === 255,
                ),
            'confirmed remote inputs',
        );
        assert.deepEqual(a.players, b.players);
        const bId = b.id;
        for (let background = 0; background < 2; background++) {
            const before = b.conn.confirmedTick;
            visibility.hidden = true;
            visibility.dispatchEvent(new Event('visibilitychange'));
            await until(() => b.conn.confirmedTick >= before + 4, 'confirmed ticks while hidden');
            assert(b.conn.ready);
            assert(a.players[bId]?.online);
            assert.equal(b.conn.lastClose, null);
            visibility.hidden = false;
            visibility.dispatchEvent(new Event('visibilitychange'));
        }
        for (let interruption = 0; interruption < 2; interruption++) {
            const beforeResume = a.conn.tick;
            b.conn.suspend();
            await until(() => a.players[bId]?.online === false, 'offline admission');
            await until(
                () => b.conn.ready && a.players[bId]?.online === true,
                'same channel resume',
            );
            assert.equal(b.id, bId);
            assert.equal(b.players[bId].dash, 1);
            assert(a.conn.tick > beforeResume);
        }
        const beforeLeave = a.conn.confirmedTick;
        b.conn.close();
        await until(() => !a.players[bId], 'confirmed departure');
        await until(() => a.conn.confirmedTick > beforeLeave, 'survivor authority keeps advancing');
        assert(a.savedTicks.some((s) => s.predicted && !s.replay));
        assert(a.savedTicks.every((s) => s.tick % interval === 0));
        assert(a.savedTicks.every((s) => !s.replay || (!s.predicted && s.repairs === 1)));
        assert(a.conn.saveConfirmed().ticks <= a.conn.confirmedTick);
        a.conn.finish();
        a.conn.suspend();
        await until(() => a.conn.connection.ended, 'sealed result connection cleanup');
        assert.equal(a.status, '온라인');
        if (!workerEndpoint) {
            server.setAvailable(false);
            assert.equal(
                (await RaidEntryProbe.check({ healthUrl: server.url + '/health' })).mode,
                'local',
            );
        }
    } finally {
        clearInterval(timer);
        for (const item of clients) item.conn.close();
        await server.close();
    }
});

test('channel directory fills one channel before assigning the next', async () => {
    const server = await relayForTest();
    const sockets = [];
    try {
        const { capacity } = RAID_NETWORK_SETTINGS;
        const url = server.url.replace(/^http/, 'ws') + '/multiplayer?tier=2';
        // Welcome-only seats expire. Open together so every seat is still held on remote relays.
        const routes = await Promise.all(
            Array.from({ length: capacity + 1 }, async () => {
                const socket = new WebSocket(url);
                sockets.push(socket);
                const welcome = await new Promise((resolve, reject) => {
                    const timer = setTimeout(() => reject(Error('Seat reservation timeout')), 4000);
                    socket.addEventListener(
                        'error',
                        () => {
                            clearTimeout(timer);
                            reject(Error('WebSocket seat reservation failed'));
                        },
                        { once: true },
                    );
                    socket.addEventListener(
                        'message',
                        (event) => {
                            clearTimeout(timer);
                            resolve(JSON.parse(event.data));
                        },
                        { once: true },
                    );
                });
                assert.equal(welcome.type, 'welcome');
                return welcome.channel;
            }),
        );
        assert(sockets.every((socket) => socket.readyState === WebSocket.OPEN));
        const sizes = Array.from(
            new Set(routes),
            (channel) => routes.filter((route) => route === channel).length,
        );
        assert.deepEqual(
            sizes.sort((a, b) => a - b),
            [1, capacity],
        );
    } finally {
        for (const socket of sockets) socket.close();
        await server.close();
    }
});

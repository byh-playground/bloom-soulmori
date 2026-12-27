import { SLOT, RaidLoadout } from '../../src/progression/model.js';
import { RaidCheckpointCodec } from '../../src/raid/checkpoint.js';
import { createRaidHeadlessWorld } from '../../src/raid/raid-headless-world.js';
import { RAID_RELAY_CLOCK } from '../../src/raid/relay/relay-clock.js';
import {
    MultiplayerController,
    createRegionCommandInbox,
    encodeRegionCommands,
    encodeRegionCommandSeal,
} from '../../src/vendor/gamekit/multiplayer.js';
import { RAID_NETWORK_SETTINGS, RAID_CHANNELS } from '../../src/raid/network-settings.js';
import { openMeshRtcPeer } from '../../src/vendor/gamekit/transport.js';
import { commandId, encodeMeshSeal, readMeshSeal, rebuildMeshSeal } from './mesh-seal.mjs';

const EPOCH = 3;
const FIRST = 8;
const END = 70;
const TICK_MS = 50;
const INPUT = 1;
const SEAL = 2;
const REPAIR = 3;
const EXACT = 4;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const hex = (bytes) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
const sha256 = async (bytes) => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));
const key = (seat, sequence) => commandId(seat, sequence);
function control(type, tick, length = 3) {
    const data = new Uint8Array(length);
    data[0] = type;
    new DataView(data.buffer).setUint16(1, tick);
    return data;
}

function inputFrame(tick, sequence, payload) {
    const data = control(INPUT, tick, 10);
    new DataView(data.buffer).setUint32(3, sequence);
    data.set(payload, 7);
    return data;
}

function inputFrom(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return { tick: view.getUint16(1), sequence: view.getUint32(3), payload: bytes.slice(7) };
}

/** Fixed identity and epoch: a private test signaling table stands in for real room admission. */
async function rtcLink(onMessage, onError, left, right, sockets, peers) {
    const listener = new Map();
    const bind = (from, to, initiator) =>
        openMeshRtcPeer({
            signalType: 'raid-star-signal',
            snapshotBytes: RAID_CHANNELS.snapshotBytes,
            id: String(from),
            epoch: EPOCH,
            remoteId: String(to),
            initiator,
            rtcConfig: { iceServers: [] },
            send(packet) {
                if (packet.to !== String(to)) return false;
                queueMicrotask(() => listener.get(to)?.({ ...packet, from: String(from) }));
                return true;
            },
            subscribe(callback) {
                listener.set(from, callback);
                return () => listener.delete(from);
            },
        }).then((peer) => {
            peers.push(peer);
            sockets[from].set(to, peer.socket);
            peer.socket.addEventListener('message', ({ data }) => {
                try {
                    Promise.resolve(onMessage(from, to, new Uint8Array(data))).catch(onError);
                } catch (error) {
                    onError(error);
                }
            });
        });
    const listenerReady = bind(right, left, false);
    await Promise.all([listenerReady, bind(left, right, true)]);
}

export async function runNativeMesh({
    arm,
    count,
    legMs,
    faults,
    memory = false,
    mode = 'fixture',
    hostPreview = '40hz',
    senderRotation = 0,
    advanceRotation = 0,
}) {
    if (!['star', 'mesh'].includes(arm) || ![4, 8].includes(count))
        throw new Error('Invalid lab case');
    const ids = Array.from({ length: count }, (_, i) => 'p' + i);
    const spacingMs = count === 8 ? 6 : 4;
    const group = {
        id: 'mesh-rtc-lab',
        epoch: EPOCH,
        hostId: 'relay',
        hostKind: 'server',
        players: ids,
    };
    const controller = new MultiplayerController(RAID_NETWORK_SETTINGS);
    const launchSeed = 91;
    const loadout = Object.fromEntries(Object.keys(SLOT).map((slot) => [slot, null]));
    const launchProfile = RaidLoadout.validateRaidLoadout(loadout, 'feather');
    const members = ids.map((playerId) => ({
        type: 'join',
        playerId,
        meta: { loadout, look: 'feather' },
    }));
    const host = controller.createHost({ group, tick: 0 });
    const sockets = ids.map(() => new Map());
    const pcs = [];
    const logs = [];
    const repairs = [];
    const timers = new Set();
    const accepted = new Map();
    const pendingRelay = [];
    const pendingHostPreview = [];
    const outstanding = ids.map(() => new Map());
    const open = ids.map(() => new Map());
    const queues = ids.map(() => Promise.resolve());
    const sealed = new Map(); // RAM journal: immutable canonical rows for this bounded run only.
    const first = ids.map(() => new Set());
    const spec = ids.map(() => new Set());
    const errors = [];
    const rollbackSamples = ids.map(() => null);
    let stopped = false;
    function event(kind, seat, fields = {}) {
        logs.push({ kind, at: performance.now(), peer: ids[seat], ...fields });
    }
    function schedule(fn, delay) {
        const timer = setTimeout(() => {
            timers.delete(timer);
            if (stopped) return;
            try {
                fn();
            } catch (error) {
                errors.push(error);
            }
        }, delay);
        timers.add(timer);
    }
    function send(from, to, lane, bytes) {
        if (from === to) throw new Error('Self traffic is not off-device');
        schedule(() => {
            sockets[from].get(to).send(bytes);
            event('tx', from, { to: ids[to], lane, bytes: bytes.length + 5 });
        }, legMs);
    }
    function stage(seat, sender, { tick, sequence, payload }, order) {
        const commandId = key(sender, sequence);
        event('provisionReceive', seat, {
            commandId,
            tick,
            simulationHead: replicas[seat].tick,
            confirmed: replicas[seat].confirmedBoundary,
        });
        if (arm === 'mesh') {
            if (
                tick < replicas[seat].replica.sealedThrough ||
                tick > replicas[seat].confirmedBoundary + 24
            )
                return;
            const previous = open[seat].get(commandId);
            if (previous) return;
            if (open[seat].size >= 512) throw new Error('Bounded provisional cache overflow');
            open[seat].set(commandId, { tick, payload });
        }
        if (seat !== sender)
            replicas[seat].receiveAcceptedCommand({
                tick,
                playerId: ids[sender],
                sequence,
                payload,
                order,
            });
    }
    function accept(from, { tick, sequence, payload }) {
        const result = host.reserve(ids[from], sequence, payload, tick, (row) => {
            const commandId = key(from, sequence);
            accepted.set(commandId, row);
            event('accepted', 0, {
                commandId,
                tick,
                order: row.order,
                digest: hex(payload),
                authorityTick: host.nextTick,
            });
            pendingRelay.push(row);
            if (hostPreview === 'accept') stage(0, from, row, row.order);
            else if (hostPreview === '20hz') pendingHostPreview.push(row);
        });
        if (result !== 'accepted') throw new Error('Unplanned canonical rejection: ' + result);
    }
    function receivePacket(seat, packet) {
        if (!replicas[seat].replica.receive(group.hostId, packet))
            throw new Error('Replica refused the canonical tick');
    }
    function repair(seat, tick) {
        if (outstanding[seat].has(tick) || outstanding[seat].size)
            throw new Error('Duplicate repair');
        repairs.push({ peer: ids[seat], tick });
        return new Promise((resolve, reject) => {
            outstanding[seat].set(tick, resolve);
            send(seat, 0, 'repair-request', control(REPAIR, tick));
            schedule(() => {
                if (outstanding[seat].delete(tick))
                    reject(new Error('Exact repair deadline expired'));
            }, 1000);
        });
    }
    function onMessage(to, from, bytes) {
        const kind = bytes[0];
        if (kind === INPUT && bytes.length === 10) {
            const input = inputFrom(bytes);
            return to === 0 ? accept(from, input) : arm === 'mesh' && stage(to, from, input);
        }
        if (to === 0 && kind === REPAIR && arm === 'mesh' && bytes.length === 3) {
            const tick = new DataView(bytes.buffer, bytes.byteOffset).getUint16(1);
            const packet = sealed.get(tick);
            if (!packet) return;
            const exact = control(EXACT, tick, 3 + packet.commands.length * 3);
            packet.commands.forEach(({ payload }, i) => exact.set(payload, 3 + i * 3));
            send(0, from, 'repair-response', exact);
            return;
        }
        if (from !== 0 || to === 0) throw new Error('Control frame was not sent by host');
        if (arm === 'star') {
            if (kind === 253 || kind === 252) {
                inboxes[to].receive(bytes);
                return;
            }
            if (kind !== 254) throw new Error('Invalid star frame');
            const tick = new DataView(bytes.buffer, bytes.byteOffset).getUint32(5);
            event('sealReceive', to, { tick });
            inboxes[to].receive(bytes);
            return;
        }
        if (kind === EXACT && bytes.length >= 3 && (bytes.length - 3) % 3 === 0) {
            const tick = new DataView(bytes.buffer, bytes.byteOffset).getUint16(1);
            const resolve = outstanding[to].get(tick);
            if (!outstanding[to].delete(tick)) throw new Error('Unsolicited exact repair');
            resolve(
                Array.from({ length: (bytes.length - 3) / 3 }, (_, i) =>
                    bytes.slice(3 + i * 3, 6 + i * 3),
                ),
            );
            return;
        }
        if (kind !== SEAL) throw new Error('Invalid mesh control');
        const seal = readMeshSeal(bytes.subarray(1), EPOCH);
        event('sealReceive', to, { tick: seal.tick });
        const queued = queues[to].then(async () => {
            const payloads = await rebuildMeshSeal(
                seal,
                (seat, sequence, tick) => {
                    const saved = open[to].get(key(seat, sequence));
                    return saved?.tick === tick ? saved.payload : null;
                },
                (tick) => repair(to, tick),
            );
            receivePacket(to, {
                version: 1,
                groupId: group.id,
                epoch: EPOCH,
                fromTick: seal.tick,
                toTick: seal.tick + 1,
                commands: seal.refs.map(({ seat, sequence }, i) => ({
                    playerId: ids[seat],
                    sequence,
                    tick: seal.tick,
                    payload: payloads[i],
                })),
            });
            for (const [id, row] of open[to]) if (row.tick <= seal.tick) open[to].delete(id);
        });
        queues[to] = queued;
        return queued;
    }

    const replicas = ids.map((localPlayerId, seat) => {
        let state = Uint32Array.of(2166136261, 0);
        let actualRaid;
        let graphPort;
        if (mode === 'raid') {
            actualRaid = createRaidHeadlessWorld({ launchSeed, dungeonTier: 1, launchProfile });
            actualRaid.bindConnection({ connection: { confirmedBacklog: 0 } });
            actualRaid.welcome(localPlayerId);
            actualRaid.prime({ seed: launchSeed, tick: 0 });
            const codec = new RaidCheckpointCodec(actualRaid.checkpoint);
            graphPort = {
                saveGraph: codec.saveGraph.bind(codec),
                loadGraph: (graph) => actualRaid.restore(codec.loadGraph(graph)),
                exportConfirmed: codec.exportConfirmed.bind(codec),
                estimateGraphBytes: codec.estimateGraphBytes.bind(codec),
            };
        } else {
            // Order-sensitive diagnostic world: equal hashes require exact bytes and order.
            graphPort = {
                save: () => new Uint8Array(state.buffer).slice(),
                load: (bytes) => {
                    state = new Uint32Array(bytes.slice().buffer);
                },
            };
        }
        return controller.createRollbackReplica({
            group,
            tick: 0,
            localPlayerId,
            adapter: {
                ...graphPort,
                step({ tick, commands, predicted, resimulating }) {
                    if (actualRaid)
                        actualRaid.tick(commands, {
                            tick,
                            membership: tick === 0 ? members : [],
                            resimulating,
                        });
                    else {
                        state[0] = Math.imul(state[0] ^ tick, 16777619);
                        state[1] += 1;
                    }
                    for (const { playerId, sequence, payload } of commands) {
                        const source = ids.indexOf(playerId);
                        const commandId = key(source, sequence);
                        if (!actualRaid)
                            for (const value of [source, sequence, ...payload])
                                state[0] = Math.imul(state[0] ^ value, 16777619);
                        if (predicted && !resimulating && !spec[seat].has(commandId)) {
                            spec[seat].add(commandId);
                            event('specApply', seat, { tick, commandId });
                        }
                        if (!first[seat].has(commandId)) {
                            first[seat].add(commandId);
                            event('firstApply', seat, { tick, commandId, resimulating, predicted });
                        }
                    }
                },
            },
            onEvent(evt) {
                if (evt.type === 'rollback')
                    rollbackSamples[seat] = {
                        tick: evt.from,
                        depth: evt.target - evt.from,
                        at: performance.now(),
                    };
            },
        });
    });
    const inboxes = replicas.map(({ replica }, seat) =>
        createRegionCommandInbox({
            replica,
            onCommand: ({ playerId, ...input }) => stage(seat, ids.indexOf(playerId), input),
        }),
    );

    let exportQueue = Promise.resolve();
    function forwardInputs() {
        if (!pendingRelay.length) return;
        if (hostPreview === '40hz')
            for (const row of pendingRelay) stage(0, row.playerIndex, row, row.order);
        if (arm === 'star') {
            const bytes = encodeRegionCommands(EPOCH, pendingRelay);
            for (let to = 1; to < count; to++) send(0, to, 'host-command', bytes);
        }
        pendingRelay.length = 0;
    }
    const pulse = RAID_RELAY_CLOCK.createPulse({ forwardInputs, sealTick: seal });
    function seal() {
        const tick = host.nextTick;
        if (tick > END) return;
        for (const row of pendingHostPreview) stage(0, row.playerIndex, row, row.order);
        pendingHostPreview.length = 0;
        const packet = host.seal(tick + 1);
        sealed.set(tick, packet);
        event('seal', 0, { tick });
        receivePacket(0, packet);
        if (arm === 'star') {
            const frame = encodeRegionCommandSeal(EPOCH, tick, tick + 1, packet.commands.length);
            for (let to = 1; to < count; to++) send(0, to, 'seal', frame);
        } else {
            exportQueue = exportQueue
                .then(async () => {
                    const encoded = await encodeMeshSeal({
                        tick,
                        epoch: EPOCH,
                        rows: packet.commands.map(({ playerId, ...row }) => ({
                            seat: ids.indexOf(playerId),
                            ...row,
                        })),
                    });
                    const frame = new Uint8Array(1 + encoded.length);
                    frame[0] = SEAL;
                    frame.set(encoded, 1);
                    for (let to = 1; to < count; to++) send(0, to, 'seal', frame);
                })
                .catch((error) => errors.push(error));
        }
    }
    function dispatch(seat, tick) {
        const payload =
            mode === 'raid'
                ? tick % 9 === 0
                    ? Uint8Array.of(128, 128, 1)
                    : Uint8Array.of(81 + tick, 127 + seat, 0)
                : Uint8Array.of(tick, seat, (tick ^ seat) & 0xff);
        const sequence = tick;
        const commandId = key(seat, sequence);
        event('dispatch', seat, { tick, commandId, digest: hex(payload) });
        const bytes = inputFrame(tick, sequence, payload);
        const omitHost = faults && seat === 1 && tick === 29;
        // Hold host ingress identical for A/B. The fixture explicitly drops one command
        // before authority and one only on a guest's direct data path in the fault trial.
        if (!omitHost) {
            if (seat === 0) accept(0, { tick, sequence, payload });
            else send(seat, 0, 'input-to-host', bytes);
        }
        if (arm === 'mesh') {
            stage(seat, seat, { tick, sequence, payload });
            for (let to = 1; to < count; to++) {
                if (to === seat || (faults && seat === 1 && to === 2 && tick === 34)) continue;
                send(seat, to, 'mesh-direct', bytes);
            }
        }
        // Preplanned local input tick is common to both arms; use the same speculative
        // source for local input (rather than wait for the network).
        replicas[seat].receiveAcceptedCommand({ tick, playerId: ids[seat], sequence, payload });
    }

    try {
        const links = [];
        function linkMemory(a, b) {
            for (const [from, to] of [
                [a, b],
                [b, a],
            ]) {
                sockets[from].set(to, {
                    send: (bytes) =>
                        queueMicrotask(() => {
                            try {
                                Promise.resolve(onMessage(to, from, bytes)).catch((error) =>
                                    errors.push(error),
                                );
                            } catch (error) {
                                errors.push(error);
                            }
                        }),
                });
            }
        }
        for (let a = 0; a < count; a++)
            for (let b = a + 1; b < count; b++) {
                if (arm === 'mesh' || a === 0) {
                    if (memory) {
                        linkMemory(a, b);
                        continue;
                    }
                    links.push(
                        rtcLink(onMessage, (error) => errors.push(error), a, b, sockets, pcs),
                    );
                }
            }
        await Promise.race([
            Promise.all(links),
            sleep(12000).then(() => {
                throw new Error('RTC setup timeout');
            }),
        ]);
        const start = performance.now();
        // The identical slot pattern repeats; empty intervals exercise compact null seals.
        for (let tick = FIRST; tick <= END - 3; tick++) {
            if (tick % 5 === 0) continue;
            // Spaced within the same tick; provides deterministic arrival order even at eight peers.
            for (let seat = 0; seat < count; seat++) {
                schedule(
                    () => dispatch(seat, tick),
                    (tick - 7) * TICK_MS +
                        (seat === 0 ? 0 : 1 + ((seat - 1 + senderRotation) % (count - 1))) *
                            spacingMs,
                );
            }
        }
        const lastBoundary = ids.map(() => -1);
        let previousPulse = 0;
        while (performance.now() - start < 10000) {
            if (errors.length) throw errors[0];
            const elapsed = performance.now() - start;
            const duePulse = Math.min((END + 1) * 2, Math.floor(elapsed / RAID_RELAY_CLOCK.tickMs));
            if (duePulse > previousPulse) {
                pulse(duePulse - previousPulse);
                previousPulse = duePulse;
            }
            for (let i = 0; i < count; i++) {
                const seat = (i + advanceRotation) % count;
                const began = performance.now();
                controller.advanceFrame({ now: began, replica: replicas[seat] });
                const sampledRollback = rollbackSamples[seat];
                if (sampledRollback) {
                    rollbackSamples[seat] = null;
                    event('rollback', seat, {
                        ...sampledRollback,
                        cpuMs: performance.now() - sampledRollback.at,
                    });
                }
                const boundary = replicas[seat].confirmedBoundary;
                for (let tick = lastBoundary[seat] + 1; tick < boundary; tick++)
                    event('sealApply', seat, { tick });
                lastBoundary[seat] = boundary - 1;
                event('backlog', seat, {
                    count: replicas[seat].replica.sealedThrough - boundary,
                    cpuMs: performance.now() - began,
                });
            }
            if (replicas.every((replica) => replica.confirmedBoundary === END + 1)) break;
            await sleep(4);
        }
        if (!replicas.every((replica) => replica.confirmedBoundary === END + 1))
            throw new Error('Did not reach common terminal boundary');
        if (errors.length) throw errors[0];
        const hashes = await Promise.all(
            replicas.map(async (replica, seat) => {
                const value = await sha256(replica.saveExactConfirmed(END + 1).bytes);
                event('stateHash', seat, { tick: END, digest: value });
                return value;
            }),
        );
        if (new Set(hashes).size !== 1) throw new Error('Clients diverged');
        if (faults && arm === 'mesh') {
            if (accepted.has(key(1, 29)) || !spec[2].has(key(1, 29)))
                throw new Error('Host-missed case did not execute speculatively then get excluded');
            if (
                !accepted.has(key(1, 34)) ||
                !repairs.some(({ peer, tick }) => peer === ids[2] && tick === 34)
            )
                throw new Error('Guest-missed committed case did not repair');
        }
        const canonical = Array.from(sealed.values(), ({ fromTick, commands }) => [
            fromTick,
            commands.map(({ playerId, sequence, payload }) => [playerId, sequence, hex(payload)]),
        ]);
        return {
            arm,
            hostPreview,
            config: {
                replay: mode === 'raid' ? 'headless-dungeon-01' : 'fixture-01',
                seed: mode === 'raid' ? launchSeed : 2166136261,
                peers: ids,
                host: ids[0],
                tps: 20,
                impairment: {
                    legMs,
                    faults,
                    spacingMs,
                    senderRotation,
                    advanceRotation,
                    carrier: memory ? 'diagnostic-memory' : 'native-rtc',
                },
                firstTick: 0,
                lastTick: END,
                hashTicks: [END],
                durationMs: (END + 1) * TICK_MS,
                clock: { domain: 'same-page-monotonic' },
            },
            events: logs,
            repairs,
            connections: pcs.length / 2,
            canonical,
            hashes,
        };
    } finally {
        stopped = true;
        for (const timer of timers) clearTimeout(timer);
        for (const pc of pcs) pc.close();
    }
}

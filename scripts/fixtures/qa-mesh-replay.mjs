import {
    MultiplayerController,
    createRegionCommandInbox,
    encodeRegionCommands,
    encodeRegionCommandSeal,
} from '../../src/vendor/gamekit/multiplayer.js';
import { RAID_NETWORK_SETTINGS } from '../../src/raid/network-settings.js';
import { openRaidRtcPeer } from '../../src/raid/relay/raid-rtc-peer.js';
import {
    createMeshHostCommandPort,
    MESH_CANONICAL_TAG,
} from '../../src/raid/relay/mesh-host-command-port.js';
import { MeshCommandReceiver } from '../../src/raid/relay/mesh-command-receiver.js';
import { encodeMeshDirect, readMeshDirect } from '../../src/raid/relay/mesh-preview-fleet.js';

const STEP_MS = 50;
const INPUT_MS = 25;
const HOLD_MS = 150;
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));
const utf8 = new TextEncoder();
const idOf = ({ playerId, sequence }) => playerId + ':' + sequence;
const rank = (p, values) =>
    values.length ? [...values].sort((a, b) => a - b)[Math.ceil(p * values.length) - 1] : null;
const metric = (values) => ({
    n: values.length,
    p50: rank(0.5, values),
    p95: rank(0.95, values),
    max: rank(1, values),
});

async function connect(ids, epoch, left, right, sockets, links, receive) {
    const inbox = new Map();
    const make = (from, to, initiator) =>
        openRaidRtcPeer({
            id: ids[from],
            remoteId: ids[to],
            epoch,
            rtcConfig: { iceServers: [] },
            initiator,
            send(packet) {
                queueMicrotask(() => inbox.get(to)?.({ ...packet, from: ids[from] }));
                return true;
            },
            subscribe(callback) {
                inbox.set(from, callback);
                return () => inbox.delete(from);
            },
        }).then((peer) => {
            sockets[from].set(to, peer.socket);
            links.push(peer);
            peer.socket.addEventListener('message', ({ data }) => receive(from, to, data));
        });
    await Promise.all([make(right, left, false), make(left, right, true)]);
}

function verifyTape({ config, seals }) {
    if (
        ![4, 8].includes(config.roster.length) ||
        new Set(config.roster).size !== config.roster.length ||
        !Number.isSafeInteger(config.epoch) ||
        !Number.isSafeInteger(config.firstTick) ||
        config.exclusiveEnd - config.firstTick !== seals.length ||
        !seals.length ||
        seals.length > 800
    )
        throw Error('Invalid tape configuration');
    const seen = new Set();
    for (const [offset, { fromTick, toTick, commands }] of seals.entries()) {
        if (fromTick !== config.firstTick + offset || toTick !== fromTick + 1)
            throw Error('Noncontiguous captured seals');
        for (const [index, row] of commands.entries()) {
            if (
                row.order !== index ||
                config.roster[row.playerIndex] !== row.playerId ||
                seen.has(idOf(row)) ||
                !Number.isSafeInteger(row.sequence) ||
                !Array.isArray(row.payload) ||
                row.payload.length !== 3 ||
                !row.payload.every((byte) => Number.isInteger(byte) && byte >= 0 && byte <= 255)
            )
                throw Error('Unreplayable canonical command');
            seen.add(idOf(row));
        }
    }
}

// Matched transport replay, not a timing benchmark for rendering or the raid simulation.
// Test-world hashes are order/byte-sensitive; installed adapters and codecs are production sources.
export async function replayCanonicalTape(
    tape,
    mode,
    { legMs = 0, fault = false, memory = false } = {},
) {
    verifyTape(tape);
    if (!['star', 'mesh'].includes(mode)) throw Error('Unknown replay topology');
    const { config, seals } = tape;
    const { epoch, firstTick, exclusiveEnd, roster: ids, groupId } = config;
    const group = {
        id: groupId,
        epoch,
        hostId: 'replay-authority',
        hostKind: 'server',
        players: ids,
    };
    const count = ids.length;
    const sockets = ids.map(() => new Map());
    const links = [];
    const timers = new Set();
    const errors = [];
    const pending = ids.map(() => null);
    const checkingCanonical = ids.map(() => false);
    const checked = ids.map(() => 0);
    const arrived = new Map();
    const states = ids.map(() => Uint32Array.of(config.seed >>> 0, 0));
    const traces = {
        receipts: {},
        firstApply: {},
        sealReceive: {},
        sealApply: {},
        bytes: {},
        hostBytes: {},
        repairs: 0,
    };
    const sealsAt = new Map();
    const dispatchAt = new Map();
    const sent = new Map();
    const accepted = new Set(seals.flatMap(({ commands }) => commands.map(idOf)));
    const port = createMeshHostCommandPort();
    const peer = (index) => hosts[index];
    const hosts = ids.map((playerId) => ({ id: playerId, socket: null }));
    const stat = (list, key, value) => {
        list[key] ??= value;
    };
    let starBuffer = [];
    const network = new MultiplayerController(RAID_NETWORK_SETTINGS);
    function schedule(run, ms) {
        const timer = setTimeout(
            () => {
                timers.delete(timer);
                try {
                    run();
                } catch (error) {
                    errors.push(error);
                }
            },
            Math.max(0, ms),
        );
        timers.add(timer);
    }
    function send(from, to, lane, frame) {
        const wire =
            typeof frame === 'string' || frame instanceof Uint8Array
                ? frame
                : JSON.stringify(frame);
        const size = typeof wire === 'string' ? utf8.encode(wire).length : wire.length;
        schedule(() => {
            sockets[from].get(to).send(wire);
            traces.bytes[lane] =
                (traces.bytes[lane] ?? 0) + size + 5 * Math.max(1, Math.ceil(size / 12288));
            if (from === 0)
                traces.hostBytes[lane] =
                    (traces.hostBytes[lane] ?? 0) + size + 5 * Math.max(1, Math.ceil(size / 12288));
        }, legMs);
        return true;
    }
    function provisional(seat, row) {
        const sender = ids.indexOf(row.playerId);
        if (sender !== seat)
            stat(
                traces.receipts,
                seat + '|' + idOf(row),
                performance.now() - dispatchAt.get(idOf(row)),
            );
        replicas[seat].receiveAcceptedCommand(row);
    }
    const replicas = ids.map((localPlayerId, seat) =>
        network.createRollbackReplica({
            group,
            tick: firstTick,
            localPlayerId,
            onConfirmed({ tick, commands }) {
                const expected = seals[tick - firstTick]?.commands;
                if (
                    !expected ||
                    expected.length !== commands.length ||
                    expected.some(
                        (row, i) =>
                            idOf(row) !== idOf(commands[i]) ||
                            row.payload.join() !== commands[i].payload.join(),
                    )
                )
                    errors.push(Error('Replay confirmation differs from the tape at tick ' + tick));
                checked[seat]++;
            },
            adapter: {
                save: () => Uint8Array.from(new Uint8Array(states[seat].buffer)),
                load: (bytes) => {
                    states[seat] = new Uint32Array(bytes.slice().buffer);
                },
                step({ tick, commands }) {
                    const state = states[seat];
                    state[0] = Math.imul(state[0] ^ tick, 16777619);
                    state[1]++;
                    for (const row of commands) {
                        for (const value of [
                            ids.indexOf(row.playerId),
                            row.sequence >>> 0,
                            Math.floor(row.sequence / 2 ** 32),
                            ...row.payload,
                        ])
                            state[0] = Math.imul(state[0] ^ value, 16777619);
                        if (row.playerId !== localPlayerId)
                            stat(
                                traces.firstApply,
                                seat + '|' + idOf(row),
                                performance.now() - dispatchAt.get(idOf(row)),
                            );
                    }
                },
            },
        }),
    );
    const inboxes = replicas.map(({ replica }, seat) =>
        createRegionCommandInbox({
            replica,
            onCommand: (row) => {
                if (!checkingCanonical[seat]) provisional(seat, row);
            },
        }),
    );
    function canonical(seat, frame, quiet = true) {
        checkingCanonical[seat] = quiet;
        try {
            inboxes[seat].receive(frame);
        } finally {
            checkingCanonical[seat] = false;
        }
    }
    function repair(seat, tick) {
        if (pending[seat]) throw Error('Duplicate replay repair');
        traces.repairs++;
        return new Promise((resolve) => {
            pending[seat] = { tick, resolve };
            send(seat, 0, 'repair-request', { type: 'raid-mesh-repair', epoch, tick });
        });
    }
    const receivers = ids.map(
        (_, seat) =>
            new MeshCommandReceiver({
                epoch,
                startTick: firstTick,
                readBinding: (playerIndex) => ({ playerIndex, epoch, activeAt: firstTick }),
                deliverProvisional: (row) =>
                    provisional(seat, { ...row, playerId: ids[row.playerIndex] }),
                deliverCanonical: (frame) => canonical(seat, frame),
                requestExact: (tick) => repair(seat, tick),
            }),
    );
    function accept(from, input) {
        const playerId = ids[from];
        const cmd = sent.get(idOf({ playerId, sequence: input.sequence }));
        if (!cmd || cmd.tick !== input.tick || cmd.payload.join() !== input.payload.join())
            throw Error('Wire differs from frozen input');
        arrived.set(idOf(cmd), cmd);
        if (mode === 'star') starBuffer.push(cmd);
        else provisional(0, cmd);
    }
    function receive(seat, sender, data) {
        try {
            if (typeof data === 'string') {
                const control = JSON.parse(data);
                if (seat === 0)
                    port.receive(peer(sender), control, (frame) =>
                        send(0, sender, 'repair-response', frame),
                    );
                else if (control.type === 'raid-mesh-exact') {
                    const wait = pending[seat];
                    if (sender !== 0 || control.tick !== wait?.tick)
                        throw Error('Unexpected exact replay repair');
                    pending[seat] = null;
                    wait.resolve(control.payloads.map((row) => Uint8Array.from(row)));
                }
                return;
            }
            const wire = new Uint8Array(data);
            const direct = readMeshDirect(wire);
            if (direct) {
                if (seat === 0) accept(sender, direct);
                else if (mode === 'mesh') receivers[seat].direct(sender, direct);
                return;
            }
            if (sender !== 0) throw Error('Canonical outside authority edge');
            if (wire[0] === MESH_CANONICAL_TAG) {
                const frame = wire.slice(1);
                const tick = new DataView(frame.buffer).getUint32(5);
                stat(traces.sealReceive, seat + '|' + tick, performance.now() - sealsAt.get(tick));
                receivers[seat].seal(frame).catch((error) => errors.push(error));
            } else {
                if (wire[0] === 254) {
                    const tick = new DataView(wire.buffer, wire.byteOffset).getUint32(5);
                    stat(
                        traces.sealReceive,
                        seat + '|' + tick,
                        performance.now() - sealsAt.get(tick),
                    );
                }
                canonical(seat, wire, false);
            }
        } catch (error) {
            errors.push(error);
        }
    }
    function broadcastStar() {
        if (!starBuffer.length) return;
        starBuffer.sort((a, b) => a.tick - b.tick || a.order - b.order);
        for (const row of starBuffer) provisional(0, row);
        const frame = encodeRegionCommands(epoch, starBuffer);
        starBuffer = [];
        for (let seat = 1; seat < count; seat++) send(0, seat, 'host-command', frame);
    }
    function seal({ fromTick, toTick, commands }) {
        const rows = commands.map((row) => arrived.get(idOf(row)));
        if (rows.some((row) => !row))
            throw Error('A frozen authoring input missed the replay cutoff');
        sealsAt.set(fromTick, performance.now());
        if (mode === 'mesh') {
            const fanout = port.seal({
                group,
                canonical: { fromTick, toTick, commands: rows },
                playerIndex: (playerId) => ids.indexOf(playerId),
            });
            fanout(peer(0), (frame) => {
                canonical(0, frame);
                return true;
            });
            for (let seat = 1; seat < count; seat++)
                fanout(peer(seat), (frame) => send(0, seat, 'manifest', frame));
        } else {
            broadcastStar();
            if (rows.length) canonical(0, encodeRegionCommands(epoch, rows));
            const frame = encodeRegionCommandSeal(epoch, fromTick, toTick, rows.length);
            canonical(0, frame);
            for (let seat = 1; seat < count; seat++) send(0, seat, 'seal', frame);
        }
    }
    function dispatch(tick, commands) {
        for (const row of commands) {
            const sender = row.playerIndex;
            const key = idOf(row);
            const command = { ...row, tick, payload: Uint8Array.from(row.payload) };
            const frame = encodeMeshDirect(command);
            if (!frame) throw Error('Captured input invalid for actual direct codec');
            sent.set(key, command);
            dispatchAt.set(key, performance.now());
            if (sender) send(sender, 0, 'owner-ingress', frame);
            else accept(0, command);
            if (mode === 'mesh') {
                for (let seat = 1; seat < count; seat++) {
                    if (seat === sender || (fault && sender === 1 && seat === 2 && tick % 11 === 0))
                        continue;
                    send(sender, seat, 'direct', frame);
                }
                receivers[sender].direct(sender, command);
            } else if (sender) provisional(sender, command);
        }
    }
    try {
        const connections = [];
        for (let left = 0; left < count; left++)
            for (let right = left + 1; right < count; right++)
                if (!left || mode === 'mesh')
                    if (memory) {
                        const link = (from, to) => ({
                            send(frame) {
                                queueMicrotask(() =>
                                    receive(
                                        to,
                                        from,
                                        typeof frame === 'string' ? frame : frame.slice().buffer,
                                    ),
                                );
                            },
                            close(code, reason) {
                                errors.push(Error(code + ' ' + reason));
                            },
                        });
                        sockets[left].set(right, link(left, right));
                        sockets[right].set(left, link(right, left));
                        connections.push(Promise.resolve());
                    } else
                        connections.push(connect(ids, epoch, left, right, sockets, links, receive));
        await Promise.all(connections);
        if (mode === 'mesh') {
            // Use the same host peer object for the production local canonical branch.
            port.startLocal(peer(0));
            for (let i = 1; i < count; i++) {
                hosts[i].socket = sockets[0].get(i);
                port.startGuest(peer(i), group, firstTick, (frame) =>
                    send(0, i, 'stream-start', frame),
                );
            }
        }
        const start = performance.now() + HOLD_MS + 100;
        if (mode === 'star') {
            const first = start - HOLD_MS + (INPUT_MS >> 1);
            for (let offset = 0; offset <= seals.length * STEP_MS + HOLD_MS; offset += INPUT_MS)
                schedule(broadcastStar, first + offset - performance.now());
        }
        seals.forEach((row, index) => {
            schedule(
                () => dispatch(row.fromTick, row.commands),
                start + index * STEP_MS - HOLD_MS - performance.now(),
            );
            schedule(() => seal(row), start + index * STEP_MS - performance.now());
        });
        const deadline = start + seals.length * STEP_MS + 2500;
        while (replicas.some((item) => item.confirmedBoundary < exclusiveEnd)) {
            if (errors.length) throw errors[0];
            if (performance.now() >= deadline) throw Error('Replay did not finish');
            replicas.forEach((item, seat) => {
                const before = item.confirmedBoundary;
                network.advanceFrame({ now: performance.now(), replica: item });
                for (let tick = before; tick < item.confirmedBoundary; tick++)
                    stat(
                        traces.sealApply,
                        seat + '|' + tick,
                        performance.now() - sealsAt.get(tick),
                    );
            });
            await delay(5);
        }
        if (errors.length) throw errors[0];
        replicas.forEach((replica) => {
            if (!replica.saveExactConfirmed(exclusiveEnd))
                throw Error('No exact state at final boundary');
        });
        if (
            arrived.size !== accepted.size ||
            checked.some((n) => n !== seals.length) ||
            states.some((state) => state[1] !== seals.length || state[0] !== states[0][0])
        )
            throw Error('Replay canonical world hash mismatch');
        return {
            mode,
            connections: connections.length,
            hash: [...states[0]],
            count: accepted.size,
            traces,
        };
    } finally {
        timers.forEach(clearTimeout);
        receivers.forEach((receiver) => receiver.close());
        links.forEach((link) => link.close());
    }
}

export function compareCanonicalReplays(star, mesh, roster) {
    if (star.hash.join() !== mesh.hash.join() || star.count !== mesh.count)
        throw Error('Replay arms differ');
    function compare(field, isComparable) {
        const a = star.traces[field];
        const b = mesh.traces[field];
        const left = Object.keys(a).filter((key) => isComparable(key) && Number.isFinite(a[key]));
        const right = Object.keys(b).filter((key) => isComparable(key) && Number.isFinite(b[key]));
        const keys = left.filter((key) => Number.isFinite(b[key]));
        return {
            coverage: { star: left.length, mesh: right.length, both: keys.length },
            star: metric(keys.map((key) => a[key])),
            mesh: metric(keys.map((key) => b[key])),
            pairedDelta: metric(keys.map((key) => b[key] - a[key])),
        };
    }
    const guest = (key) =>
        !key.startsWith('0|') && !key.slice(key.indexOf('|') + 1).startsWith(roster[0] + ':');
    return {
        receiptGuestToGuest: compare('receipts', guest),
        receiptHostPath: compare('receipts', (key) => !guest(key)),
        firstApplyHostPath: compare('firstApply', (key) => !guest(key)),
        firstApplyGuestToGuest: compare('firstApply', guest),
        sealReceiveGuest: compare('sealReceive', (key) => !key.startsWith('0|')),
        sealApplyGuest: compare('sealApply', (key) => !key.startsWith('0|')),
        hostBytes: { star: star.traces.hostBytes, mesh: mesh.traces.hostBytes },
        roomBytes: { star: star.traces.bytes, mesh: mesh.traces.bytes },
        meshRepairs: mesh.traces.repairs,
        hash: star.hash,
        inputs: star.count,
        connections: [star.connections, mesh.connections],
    };
}

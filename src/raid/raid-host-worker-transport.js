import {
    createRecoverableRegionInputHost,
    createRegionInputWire,
    encodeRegionCommands,
    REGION_SYNC_VERSION,
} from '../vendor/gamekit/multiplayer.js';
import { createSimulationPacketTransport } from '../vendor/gamekit/simulation-host.js';
import { createStarRelayClock } from '../vendor/gamekit/game-server.js';
import { RAID_NETWORK_SETTINGS, RAID_COMBAT_TPS } from './network-settings.js';

const CLOCK = createStarRelayClock({ tickRate: RAID_COMBAT_TPS });

const FRAME = 'gamekit-simulation-packet-v1';
const RESPONSE_MS = 650;

function commandBytes(serialized) {
    if (
        !Array.isArray(serialized) ||
        serialized.length > 32 ||
        serialized.some((value) => !Number.isInteger(value) || value < 0 || value > 255)
    ) {
        throw new TypeError('Invalid raid command');
    }
    return Uint8Array.from(serialized);
}

function decodePacket(packet) {
    return {
        ...packet,
        commands: packet.commands.map((command) => ({
            ...command,
            payload: commandBytes(command.payload),
        })),
    };
}
function encodePacket(packet) {
    return {
        ...packet,
        commands: packet.commands.map((command) => ({
            ...command,
            payload: Array.from(command.payload),
        })),
    };
}

export function createRaidHostWorkerTransport({
    io,
    playerId,
    send,
    getReplica,
    onCommitted,
    onAuthority,
    onEarly,
    onReceipt,
    onFault,
}) {
    const links = new Map();
    const byRemote = new Map();
    const requests = new Map();
    const early = [];
    let state;
    let host;
    let hostWire;
    let closed = false;
    let nextRequest = 0;
    let nextSealAt = null;
    let nextRelayAt = null;
    let dueTick = 0;

    function request(type, fields) {
        return new Promise((resolve, reject) => {
            const id = ++nextRequest;
            const timeout = setTimeout(() => {
                requests.delete(id);
                reject(new Error('Raid authority response timed out'));
            }, RESPONSE_MS);
            requests.set(id, { resolve, reject, timeout });
            if (!send({ type, id, ...fields })) {
                clearTimeout(timeout);
                requests.delete(id);
                reject(new Error('Raid authority control connection is closed'));
            }
        });
    }

    function membership(state) {
        if (!host) return;
        for (const { playerId, tick } of state.admissions ?? []) {
            if (host.playerIndex(playerId) === undefined) host.authorizePlayerAt(playerId, tick);
        }
    }

    function change(next) {
        if (closed || next.group.epoch < (state?.group.epoch ?? 0)) return;
        const old = state;
        const changed = old?.group.epoch !== next.group.epoch;
        state = next;
        if (changed) {
            host?.dispose();
            host = hostWire = undefined;
            early.length = 0;
            nextSealAt = nextRelayAt = null;
            dueTick = next.nextTick;
            if (next.group.hostKind !== 'server' && next.group.hostId === playerId) {
                host = createRecoverableRegionInputHost({
                    authority: next,
                    options: RAID_NETWORK_SETTINGS.inputLimits,
                    async commit(_sender, packet) {
                        const result = await request('raid-host-commit', {
                            packet: encodePacket(packet),
                        });
                        if (result.canonicalPacket)
                            result.canonicalPacket = decodePacket(result.canonicalPacket);
                        return result;
                    },
                });
                hostWire = createRegionInputWire(host);
            }
            onAuthority(next, old);
        }
        membership(next);
        io.emit({ type: 'raid-host-window-state', state: next, playerId });
    }

    function remoteInput(remoteId, peer, bytes) {
        if (!state) return;
        if (!host) {
            if (remoteId !== state.group.hostId) return;
            if (onEarly(bytes)) return;
            const replica = getReplica();
            if (replica) {
                const receipt = createRegionInputWire(replica).readServer(bytes)?.receipt;
                if (receipt) onReceipt(receipt);
            }
            return;
        }
        const input = hostWire.readInput(bytes);
        if (!input || !Number.isSafeInteger(input.executeTick)) return;
        const status = host.receiveReservation(remoteId, input, (command) => early.push(command));
        if (status !== null)
            peer.send(hostWire.reservation(input.sequence, input.executeTick, status));
    }

    function dropLink(id) {
        const link = links.get(id);
        if (!link) return;
        links.delete(id);
        if (byRemote.get(link.remoteId) === id) byRemote.delete(link.remoteId);
        link.peer.close();
    }

    return Object.freeze({
        get assignment() {
            return state;
        },
        assign: change,
        receive(message) {
            if (closed) return false;
            if (message.type === 'raid-host-authority') {
                change(message.state);
                return true;
            }
            if (message.type === 'raid-host-committed') {
                onCommitted({ ...message.record, packet: decodePacket(message.record.packet) });
                return true;
            }
            if (message.type === 'raid-host-signal') {
                io.emit({ type: 'raid-host-window-signal', envelope: message.envelope });
                return true;
            }
            if (message.type === 'raid-host-reply') {
                const pending = requests.get(message.id);
                if (pending) {
                    requests.delete(message.id);
                    clearTimeout(pending.timeout);
                    pending.resolve(message.result);
                }
                return true;
            }
            return false;
        },
        receiveWindow(message) {
            if (closed) return false;
            if (message.type === FRAME)
                return links.get(message.id)?.peer.receive(message) ?? false;
            if (message.type === 'raid-host-route' || message.type === 'raid-host-link-quality') {
                send(message);
                return true;
            }
            if (message.type === 'raid-host-link-open') {
                dropLink(byRemote.get(message.remoteId));
                const peer = createSimulationPacketTransport({ id: message.id, post: io.emit });
                links.set(message.id, { peer, remoteId: message.remoteId });
                byRemote.set(message.remoteId, message.id);
                peer.subscribe((bytes) => {
                    try {
                        remoteInput(message.remoteId, peer, bytes);
                    } catch (error) {
                        onFault(error);
                    }
                });
                return true;
            }
            if (message.type === 'raid-host-link-closed') {
                dropLink(message.id);
                return true;
            }
            return false;
        },
        async read(tick) {
            const record = await request('raid-host-catch-up', { tick });
            return record.status === 'batch'
                ? { ...record, packet: decodePacket(record.packet) }
                : record;
        },
        submit(sequence, payload, executeTick) {
            if (!state || closed) return false;
            const { group } = state;
            const input = {
                version: REGION_SYNC_VERSION,
                groupId: group.id,
                epoch: group.epoch,
                sequence,
                executeTick,
                payload,
            };
            if (host) {
                const status = host.receiveReservation(playerId, input, (command) =>
                    early.push(command),
                );
                if (status !== null) onReceipt({ sequence, tick: executeTick, status });
                return status !== null;
            }
            if (group.hostKind === 'server') {
                const pending = request('raid-host-fallback-input', {
                    packet: { ...input, payload: Array.from(payload) },
                });
                void pending.then((result) => {
                    if (typeof result.accepted === 'string')
                        onReceipt({ sequence, tick: executeTick, status: result.accepted });
                }, onFault);
                return true;
            }
            const peer = links.get(byRemote.get(group.hostId))?.peer;
            const replica = getReplica();
            return (
                !!replica &&
                !!peer &&
                peer.send(createRegionInputWire(replica).input(sequence, payload, executeTick))
            );
        },
        pulse(now) {
            if (!host || closed) return;
            const tickMs = 1000 / CLOCK.sealHz;
            const relayMs = 1000 / CLOCK.inputRelayHz;
            nextRelayAt ??= now + relayMs;
            if (now >= nextRelayAt) {
                nextRelayAt = now + relayMs;
                if (early.length) {
                    const bytes = encodeRegionCommands(state.group.epoch, early.splice(0));
                    onEarly(bytes);
                    for (const link of links.values()) link.peer.send(bytes);
                }
            }
            nextSealAt ??= now + tickMs;
            if (now >= nextSealAt) {
                const due = 1 + Math.floor((now - nextSealAt) / tickMs);
                nextSealAt += due * tickMs;
                dueTick += due;
            }
            if (dueTick > host.nextTick) {
                const target = Math.min(dueTick, host.nextTick + host.limits.maxBatchTicks);
                void host.flush(target).catch(onFault);
            }
        },
        close() {
            closed = true;
            host?.dispose();
            for (const id of links.keys()) dropLink(id);
            for (const { reject, timeout } of requests.values()) {
                clearTimeout(timeout);
                reject(new Error('Raid authority transport closed'));
            }
            requests.clear();
            early.length = 0;
        },
    });
}

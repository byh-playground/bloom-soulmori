import {
    createRecoverableRegionInputHost,
    createRegionInputWire,
    encodeRegionCommands,
    REGION_SYNC_VERSION,
} from '../vendor/gamekit/multiplayer.js';
import { createSimulationPacketTransport } from '../vendor/gamekit/simulation-host.js';
import { createStarRelayClock } from '../vendor/gamekit/game-server.js';
import { RaidRtcConfirmation } from './raid-rtc-confirmation.js';
import { RAID_NETWORK_SETTINGS, RAID_COMBAT_TPS } from './network-settings.js';

const CLOCK = createStarRelayClock({ tickRate: RAID_COMBAT_TPS });

const FRAME = 'gamekit-simulation-packet-v1';
const RESPONSE_MS = 650;
const LIVENESS_MS = 150;
const COMMIT_RETRY_DELAY_MS = 50;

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

class RaidHostWorkerTransport {
    #io;
    #playerId;
    #callbacks;
    #links = new Map();
    #byRemote = new Map();
    #requests = new Map();
    #early = [];
    #state;
    #host;
    #hostWire;
    #rtc;
    #closed = false;
    #nextRequest = 0;
    #nextSealAt = null;
    #nextRelayAt = null;
    #dueTick = 0;
    #retryAt = 0;
    #commitFlushing = false;
    #nextLivenessAt = null;
    #livenessSequence = 0;

    constructor({ io, playerId, ...callbacks }) {
        this.#io = io;
        this.#playerId = playerId;
        this.#callbacks = callbacks;
    }

    get assignment() {
        return this.#state;
    }

    #request(type, fields) {
        return new Promise((resolve, reject) => {
            const id = ++this.#nextRequest;
            const timeout = setTimeout(() => {
                this.#requests.delete(id);
                reject(new Error('Raid authority response timed out'));
            }, RESPONSE_MS);
            this.#requests.set(id, { resolve, reject, timeout });
            if (!(0, this.#callbacks.send)({ type, id, ...fields })) {
                clearTimeout(timeout);
                this.#requests.delete(id);
                reject(new Error('Raid authority control connection is closed'));
            }
        });
    }

    assign(next) {
        if (this.#closed || next.group.epoch < (this.#state?.group.epoch ?? 0)) return;
        const old = this.#state;
        const changed = old?.group.epoch !== next.group.epoch;
        this.#state = next;
        if (changed) {
            this.#host?.dispose();
            this.#host = this.#hostWire = undefined;
            this.#rtc?.close();
            this.#rtc = new RaidRtcConfirmation({
                playerId: this.#playerId,
                request: (...args) => this.#request(...args),
                send: this.#callbacks.send,
                peerIds: () => [...this.#byRemote.keys()],
                sendPeer: (id, bytes) => this.#links.get(this.#byRemote.get(id))?.peer.send(bytes),
                publish: this.#callbacks.onCommitted,
            });
            this.#early.length = 0;
            this.#nextSealAt = this.#nextRelayAt = null;
            this.#dueTick = next.nextTick;
            this.#retryAt = 0;
            this.#commitFlushing = false;
            this.#nextLivenessAt = null;
            this.#livenessSequence = 0;
            if (next.group.hostKind !== 'server' && next.group.hostId === this.#playerId) {
                this.#host = createRecoverableRegionInputHost({
                    authority: next,
                    options: RAID_NETWORK_SETTINGS.inputLimits,
                    commit: async (_sender, packet) => {
                        if (this.#rtc.active) {
                            return this.#rtc.commit(packet);
                        }
                        const result = await this.#request('raid-host-commit', {
                            packet: encodePacket(packet),
                        });
                        if (result.status === 'retry') {
                            // A storage failure is not a rejected proposal. GameKit retains
                            // the exact seal until the next durable receipt or authority change.
                            if (this.#state.group.epoch === packet.epoch)
                                this.#retryAt = performance.now() + COMMIT_RETRY_DELAY_MS;
                            throw new Error('Retry the pending raid seal');
                        }
                        if (result.canonicalPacket)
                            result.canonicalPacket = decodePacket(result.canonicalPacket);
                        return result;
                    },
                });
                this.#hostWire = createRegionInputWire(this.#host);
            }
            (0, this.#callbacks.onAuthority)(next, old);
        }
        this.#rtc.assign(next);
        this.#host?.importAdmissions(next.admissions);
        this.#io.emit({ type: 'raid-host-window-state', state: next, playerId: this.#playerId });
    }

    #remoteInput(remoteId, peer, bytes) {
        if (!this.#state) return;
        if (!this.#host) {
            if (remoteId !== this.#state.group.hostId) return;
            if ((0, this.#callbacks.onEarly)(bytes)) return;
            const replica = (0, this.#callbacks.getReplica)();
            if (replica) {
                const receipt = createRegionInputWire(replica).readServer(bytes)?.receipt;
                if (receipt) (0, this.#callbacks.onReceipt)(receipt);
            }
            return;
        }
        const input = this.#hostWire.readInput(bytes);
        if (!input || !Number.isSafeInteger(input.executeTick)) return;
        const status = this.#host.receiveReservation(remoteId, input, (command) =>
            this.#early.push(command),
        );
        if (status !== null)
            peer.send(this.#hostWire.reservation(input.sequence, input.executeTick, status));
    }

    #dropLink(id) {
        const link = this.#links.get(id);
        if (!link) return;
        this.#links.delete(id);
        if (this.#byRemote.get(link.remoteId) === id) this.#byRemote.delete(link.remoteId);
        link.peer.close();
    }

    receive(message) {
        if (this.#closed) return false;
        if (message.type === 'raid-host-authority') {
            this.assign(message.state);
            return true;
        }
        if (message.type === 'raid-host-rtc-extend') {
            this.#rtc?.extend(message);
            return true;
        }
        if (message.type === 'raid-host-rtc-ready') {
            this.#rtc?.ready(message);
            return true;
        }
        if (message.type === 'raid-host-rtc-freeze') {
            if (this.#rtc?.freeze(message)) (0, this.#callbacks.onFreeze)?.();
            return true;
        }
        if (message.type === 'raid-host-committed') {
            (0, this.#callbacks.onCommitted)({
                ...message.record,
                packet: decodePacket(message.record.packet),
            });
            return true;
        }
        if (message.type === 'raid-host-signal') {
            this.#io.emit({ type: 'raid-host-window-signal', envelope: message.envelope });
            return true;
        }
        if (message.type === 'raid-host-reply') {
            const pending = this.#requests.get(message.id);
            if (pending) {
                this.#requests.delete(message.id);
                clearTimeout(pending.timeout);
                pending.resolve(message.result);
            }
            return true;
        }
        return false;
    }
    receiveWindow(message) {
        if (this.#closed) return false;
        if (message.type === FRAME)
            return this.#links.get(message.id)?.peer.receive(message) ?? false;
        if (message.type === 'raid-host-route' || message.type === 'raid-host-link-quality') {
            (0, this.#callbacks.send)(message);
            return true;
        }
        if (message.type === 'raid-host-link-open') {
            this.#dropLink(this.#byRemote.get(message.remoteId));
            const peer = createSimulationPacketTransport({ id: message.id, post: this.#io.emit });
            this.#links.set(message.id, { peer, remoteId: message.remoteId });
            this.#byRemote.set(message.remoteId, message.id);
            let rtcLane = Promise.resolve();
            peer.subscribe((bytes) => {
                if (bytes[0] === 0xf3) {
                    const rtc = this.#rtc;
                    rtcLane = rtcLane
                        .then(() => rtc?.receive(message.remoteId, bytes))
                        .catch(this.#callbacks.onFault);
                    return;
                }
                try {
                    this.#remoteInput(message.remoteId, peer, bytes);
                } catch (error) {
                    (0, this.#callbacks.onFault)(error);
                }
            });
            return true;
        }
        if (message.type === 'raid-host-link-closed') {
            this.#dropLink(message.id);
            return true;
        }
        return false;
    }
    async read(tick) {
        const { rtcWindow, following, ...record } = await this.#request('raid-host-catch-up', {
            tick,
            rtcRepair: true,
        });
        if (
            rtcWindow &&
            rtcWindow.group.id === this.#state?.group.id &&
            rtcWindow.group.epoch === this.#state?.group.epoch
        ) {
            this.#rtc.assign(rtcWindow);
        }
        return record.status === 'batch'
            ? {
                  ...record,
                  packet: decodePacket(record.packet),
                  following: following?.map((range) => ({
                      ...range,
                      packet: decodePacket(range.packet),
                  })),
              }
            : record;
    }
    submit(sequence, payload, executeTick) {
        if (!this.#state || this.#closed) return false;
        const { group } = this.#state;
        const input = {
            version: REGION_SYNC_VERSION,
            groupId: group.id,
            epoch: group.epoch,
            sequence,
            executeTick,
            payload,
        };
        if (this.#host) {
            const status = this.#host.receiveReservation(this.#playerId, input, (command) =>
                this.#early.push(command),
            );
            if (status !== null)
                (0, this.#callbacks.onReceipt)({ sequence, tick: executeTick, status });
            return status !== null;
        }
        if (group.hostKind === 'server') {
            const pending = this.#request('raid-host-fallback-input', {
                packet: { ...input, payload: Array.from(payload) },
            });
            void pending.then((result) => {
                if (typeof result.accepted === 'string')
                    (0, this.#callbacks.onReceipt)({
                        sequence,
                        tick: executeTick,
                        status: result.accepted,
                    });
            }, this.#callbacks.onFault);
            return true;
        }
        const peer = this.#links.get(this.#byRemote.get(group.hostId))?.peer;
        const replica = (0, this.#callbacks.getReplica)();
        return (
            !!replica &&
            !!peer &&
            peer.send(createRegionInputWire(replica).input(sequence, payload, executeTick))
        );
    }
    pulse(now) {
        if (!this.#host || this.#closed || this.#rtc.frozen) return;
        this.#rtc.pulse(this.#host, now);
        if (!this.#host.fenced && (this.#nextLivenessAt === null || now >= this.#nextLivenessAt)) {
            this.#nextLivenessAt = now + LIVENESS_MS;
            const { id: groupId, epoch } = this.#state.group;
            (0, this.#callbacks.send)({
                type: 'raid-host-liveness',
                groupId,
                epoch,
                sequence: ++this.#livenessSequence,
                observedTick: this.#host.confirmedNextTick,
            });
        }
        const tickMs = 1000 / CLOCK.sealHz;
        const relayMs = 1000 / CLOCK.inputRelayHz;
        this.#nextRelayAt ??= now + relayMs;
        if (now >= this.#nextRelayAt) {
            this.#nextRelayAt = now + relayMs;
            if (this.#early.length) {
                const bytes = encodeRegionCommands(this.#state.group.epoch, this.#early.splice(0));
                (0, this.#callbacks.onEarly)(bytes);
                for (const link of this.#links.values()) link.peer.send(bytes);
            }
        }
        this.#nextSealAt ??= now + tickMs;
        if (now >= this.#nextSealAt) {
            const due = 1 + Math.floor((now - this.#nextSealAt) / tickMs);
            this.#nextSealAt += due * tickMs;
            this.#dueTick += due;
        }
        if (
            !this.#commitFlushing &&
            now >= this.#retryAt &&
            (this.#host.hasPendingSeal || this.#dueTick > this.#host.nextTick)
        ) {
            const target = this.#rtc.target(
                this.#host.nextTick,
                Math.min(this.#dueTick, this.#host.nextTick + this.#host.limits.maxBatchTicks),
            );
            if (!this.#host.hasPendingSeal && target <= this.#host.nextTick) return;
            const host = this.#host;
            this.#commitFlushing = true;
            void host
                .flush(target)
                .catch(this.#callbacks.onFault)
                .finally(() => {
                    if (this.#host === host) this.#commitFlushing = false;
                });
        }
    }
    close() {
        this.#closed = true;
        this.#rtc?.close();
        this.#host?.dispose();
        for (const id of this.#links.keys()) this.#dropLink(id);
        for (const { reject, timeout } of this.#requests.values()) {
            clearTimeout(timeout);
            reject(new Error('Raid authority transport closed'));
        }
        this.#requests.clear();
        this.#early.length = 0;
    }
}

export function createRaidHostWorkerTransport(options) {
    const transport = new RaidHostWorkerTransport(options);
    return Object.freeze({
        get assignment() {
            return transport.assignment;
        },
        assign: (state) => transport.assign(state),
        receive: (message) => transport.receive(message),
        receiveWindow: (message) => transport.receiveWindow(message),
        read: (tick) => transport.read(tick),
        submit: (...args) => transport.submit(...args),
        pulse: (now) => transport.pulse(now),
        close: () => transport.close(),
    });
}

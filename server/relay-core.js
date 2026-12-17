import {
    MultiplayerController,
    createRegionInputRelay,
    createRegionBatchJournal,
    encodeRegionCommands,
    encodeRegionCommandSeal,
} from '../src/vendor/gamekit/multiplayer.js';
import { tickTime } from '../src/vendor/gamekit/deterministic.js';
import { createChannelSeats } from '../src/vendor/gamekit/game-server.js';
import {
    CHANNEL_JOIN_CLOSE_CODES,
    matchesMultiplayerVersion,
} from '../src/vendor/gamekit/transport.js';
import {
    RAID_NETWORK_SETTINGS,
    RAID_CHANNELS,
    RAID_COMBAT_TPS,
    RAID_LIMIT_MS,
    RAID_LOOT_GRACE_MS,
    RAID_COMPATIBILITY,
    RAID_JOIN_LEAD_TICKS,
} from '../src/raid/network-settings.js';

import { RAID_RELAY_CLOCK } from './relay-clock.js';
import {
    sendRaidMessage,
    sendRaidStream,
    relayRaidEmote,
    deliverRaidInput,
    parseRaidControl,
} from './relay-wire.js';
import { createRaidHostRecovery, RaidRoomConnection } from './raid-host-recovery.js';

const limitTicks = tickTime({ tickRate: RAID_COMBAT_TPS }).ceilTicks(RAID_LIMIT_MS);

const roundEndTicks = tickTime({ tickRate: RAID_COMBAT_TPS }).ceilTicks(
    RAID_LIMIT_MS + RAID_LOOT_GRACE_MS,
);

// Input-only room. Seats and ordered admission/commands share a single owner.
class RaidRelayRoom {
    #now;
    #uuid;
    #onDiagnostic;
    #network = new MultiplayerController(RAID_NETWORK_SETTINGS);
    #seats;
    #peers = new Map();
    #admissions = [];
    #events = [];
    #commandsToSend = [];
    #sentOpenCommands = [];
    #host = null;
    #relay = null;
    #journal = null;
    #seed = 0;
    #drainDeadline = null;
    #connection = new RaidRoomConnection({
        getSeats: () => this.#seats,
        peers: this.#peers,
        uuid: () => this.#uuid(),
        now: () => this.#now(),
        isOpen: () => Boolean(this.#host),
        joinClosed: () => this.#joinClosed(),
        receive: (peer, data) => this.#receive(peer, data),
        remove: (peer) => this.#remove(peer, peer.admitted),
        onDiagnostic: (event) => this.#onDiagnostic(event),
        nextTick: () => this.#host?.nextTick,
        membership: (...args) => this.#membership(...args),
    });
    #streamPulse = null;
    #recoveryOptions;
    #recovery = null;
    #bootPending = null;

    constructor({
        now = Date.now,
        uuid = () => crypto.randomUUID(),
        onDiagnostic = () => {},
        recovery,
    } = {}) {
        this.#now = () => now();
        this.#uuid = () => uuid();
        this.#onDiagnostic = (event) => onDiagnostic(event);
        this.#seats = this.#makeSeats();
        this.#recoveryOptions = recovery;
    }

    #makeSeats() {
        return createChannelSeats({
            capacity: this.#network.settings.capacity,
            reconnectMs: RAID_CHANNELS.reconnectMs,
            reservationMs: RAID_CHANNELS.reservationMs,
            now: this.#now,
            token: this.#uuid,
        });
    }
    #broadcast(message) {
        for (const peer of this.#peers.values()) if (peer.streaming) sendRaidMessage(peer, message);
    }
    #broadcastStream(bytes) {
        for (const peer of this.#peers.values()) if (peer.streaming) sendRaidStream(peer, bytes);
    }
    #flushCommands() {
        if (!this.#commandsToSend.length) return;
        this.#broadcastStream(encodeRegionCommands(this.#host.group.epoch, this.#commandsToSend));
        for (const command of this.#commandsToSend) this.#sentOpenCommands.push(command);
        this.#commandsToSend.length = 0;
    }
    #seal() {
        const { packet, bytes } = this.#relay.publish(this.#host.nextTick + 1, {
            broadcast: false,
        });
        this.#journal.append(packet, bytes);
        this.#broadcastStream(
            encodeRegionCommandSeal(
                packet.epoch,
                packet.fromTick,
                packet.toTick,
                packet.commands.length,
            ),
        );
        let remaining = 0;
        for (const command of this.#sentOpenCommands) {
            if (command.tick >= packet.toTick) this.#sentOpenCommands[remaining++] = command;
        }
        this.#sentOpenCommands.length = remaining;
        const oldest = this.#journal.oldestTick ?? this.#host.nextTick;
        while (this.#events.length && this.#events[0].tick < oldest) this.#events.shift();
    }
    #membership(type, peer, tick = this.#host.nextTick) {
        if (this.#recovery) {
            const recovery = this.#recovery;
            recovery
                .control(type, peer, 0, (_control, state) => {
                    this.#broadcast({ type: 'raid-host-authority', state });
                })
                .catch(() => {});
            return;
        }
        const event = { type, playerId: peer.id, tick };
        if (type === 'join') event.meta = peer.meta;
        this.#events.push(event);
        this.#broadcast({ type: 'membership', event });
        return event;
    }
    #joinClosed() {
        return (
            this.#drainDeadline !== null ||
            (this.#host && this.#host.nextTick + RAID_JOIN_LEAD_TICKS >= limitTicks)
        );
    }
    #rejectPending(peer) {
        peer.waiting = null;
        peer.socket?.close(
            peer.admitted
                ? CHANNEL_JOIN_CLOSE_CODES.invalidSession
                : CHANNEL_JOIN_CLOSE_CODES.retryLater,
            'Round ended',
        );
    }
    #drain() {
        if (this.#drainDeadline !== null) return;
        this.#drainDeadline = this.#now() + RAID_CHANNELS.reconnectMs;
        this.#onDiagnostic({ type: 'finished', tick: this.#host?.nextTick });
        for (const peer of this.#peers.values()) if (!peer.streaming) this.#rejectPending(peer);
    }
    #reset() {
        this.#relay?.close();
        this.#recovery?.dispose();
        this.#recovery = this.#bootPending = null;
        this.#host = this.#relay = this.#journal = null;
        this.#admissions.length = this.#events.length = 0;
        this.#commandsToSend.length = this.#sentOpenCommands.length = 0;
        this.#streamPulse = null;
        this.#drainDeadline = null;
        this.#peers.clear();
        this.#seats = this.#makeSeats();
    }
    #remove(peer, hold) {
        if (!peer.socket) return;
        peer.detach?.();
        peer.detach = null;
        peer.streaming = false;
        peer.waiting = null;
        peer.socket = null;
        this.#seats.disconnect(peer.ticket, peer.connection, { hold });
        if (this.#host && peer.admitted) {
            this.#membership(
                hold ? 'offline' : 'leave',
                peer,
                Math.max(this.#host.nextTick, peer.activation),
            );
        }
        peer.expires = hold ? this.#now() + RAID_CHANNELS.reconnectMs : 0;
        if (!hold) this.#peers.delete(peer.ticket);
        this.#afterPeerRemoval(peer);
    }
    #afterPeerRemoval(peer) {
        if (!this.#host) return;
        if (![...this.#peers.values()].some((p) => p.socket && p.streaming)) {
            // No live replica can donate a checkpoint. This is a nonpersistent room.
            for (const p of this.#peers.values()) {
                this.#rejectPending(p);
                p.socket = null;
            }
            this.#reset();
            return;
        }
        if (this.#joinClosed()) return;
        for (const p of this.#peers.values()) {
            // A received snapshot no longer needs its donor while the room commits admission.
            if (p.waiting?.donor === peer.id && !p.waiting.accepting) this.#requestSnapshot(p);
        }
    }
    #attach(peer) {
        if (this.#recovery || !peer.socket || peer.detach || !this.#host.isPlayerActive(peer.id))
            return;
        peer.detach = this.#relay.attach(peer.id, {
            send: (bytes) => sendRaidMessage(peer, bytes),
            subscribe(listener) {
                peer.input = listener;
                return () => {
                    peer.input = null;
                };
            },
        });
    }
    #begin(peer) {
        if (this.#recoveryOptions) return this.#beginRecovery(peer);
        this.#seed = crypto.getRandomValues(new Uint32Array(1))[0];
        const group = {
            id: this.#uuid(),
            epoch: 0,
            hostId: 'relay',
            hostKind: 'server',
            players: [peer.id],
        };
        this.#host = this.#network.createHost({ group });
        this.#streamPulse = RAID_RELAY_CLOCK.createPulse({
            forwardInputs: () => this.#flushCommands(),
            sealTick: () => this.#seal(),
        });
        this.#relay = createRegionInputRelay({
            host: this.#host,
            onReservedCommand: (command) => {
                this.#commandsToSend.push(command);
            },
            onPeerError: (_error, id) => {
                const p = [...this.#peers.values()].find((item) => item.id === id);
                p?.socket?.close(1011, 'Input relay error');
            },
        });
        this.#journal = createRegionBatchJournal({
            group: this.#host.group,
            maxTicks: RAID_CHANNELS.journalTicks,
            maxPackets: RAID_CHANNELS.journalTicks,
            maxBytes: RAID_CHANNELS.snapshotBytes,
        });
        this.#onDiagnostic({ type: 'start' });
        const event = { type: 'join', playerId: peer.id, tick: 0, meta: peer.meta };
        this.#events.push(event);
        peer.admitted = true;
        peer.activation = 0;
        sendRaidMessage(peer, {
            type: 'start',
            group: this.#host.group,
            seed: this.#seed,
            tick: 0,
            admissions: [],
            events: [event],
            snapshot: null,
            sequenceBase: peer.sequenceBase,
        });
        peer.streaming = true;
        this.#attach(peer);
    }
    #beginRecovery(peer) {
        const recovery = createRaidHostRecovery(this.#recoveryOptions, {
            raidId: this.#uuid(),
            now: this.#now,
            broadcast: (message) => this.#broadcast(message),
            isEligible: (id) => this.#connection.isEligible(id),
            getPeer: (id) => [...this.#peers.values()].find((peer) => peer.id === id),
            isCurrent: () => this.#recovery === recovery,
            joinClosed: () => this.#joinClosed(),
            reject: (peer) => this.#rejectPending(peer),
            retryCheckpoint: (peer, waiting) => {
                setTimeout(() => {
                    if (this.#recovery === recovery && peer.waiting === waiting)
                        this.#requestSnapshot(peer, waiting.deadline);
                }, 150);
            },
            onError: (error) =>
                this.#onDiagnostic({ type: 'recovery-error', message: error.message }),
        });
        this.#recovery = recovery;
        this.#bootPending = recovery
            .startFirst(
                peer,
                (seed) => {
                    this.#host = recovery.cursor;
                    this.#seed = seed;
                    this.#onDiagnostic({ type: 'start' });
                },
                () => this.#reset(),
            )
            .finally(() => {
                if (this.#recovery === recovery) this.#bootPending = null;
            });
    }

    #requestSnapshot(peer, deadline = this.#now() + RAID_CHANNELS.joinTimeoutMs) {
        if (!peer.socket || this.#now() >= deadline) return this.#rejectPending(peer);
        const donor = [...this.#peers.values()].find(
            (p) => p !== peer && p.streaming && p.socket?.readyState === 1 && p.admitted,
        );
        if (!donor) {
            this.#rejectPending(peer);
            return;
        }
        peer.waiting = {
            id: this.#uuid(),
            donor: donor.id,
            deadline,
        };
        sendRaidMessage(donor, { type: 'checkpoint-request', id: peer.waiting.id });
    }
    #acceptSnapshot(donor, message) {
        const peer = this.#connection.findWaiting(donor.id, message.id);
        if (!peer || !this.#host || !peer.socket) return;
        if (this.#joinClosed()) return this.#rejectPending(peer);
        if (!RaidRoomConnection.isCheckpointFrame(message, this.#host.nextTick)) {
            peer.socket.close(1011, 'Invalid checkpoint');
            return;
        }
        if (this.#recovery) return this.#recovery.acceptSnapshot(peer, message, this.#seed);
        this.#acceptLegacySnapshot(peer, message);
    }
    #acceptLegacySnapshot(peer, message) {
        const tail =
            message.tick === this.#host.nextTick ? [] : this.#journal.readFrom(message.tick);
        this.#onDiagnostic({
            type: 'checkpoint',
            tick: message.tick,
            hostTick: this.#host.nextTick,
            tail: tail?.length,
        });
        if (!tail) {
            peer.socket.close(CHANNEL_JOIN_CLOSE_CODES.retryLater, 'Checkpoint too old');
            return;
        }
        const reconnect = peer.admitted;
        const activation = this.#host.nextTick + RAID_JOIN_LEAD_TICKS;
        if (!reconnect) {
            if (
                this.#admissions.length + this.#host.group.players.length >=
                this.#network.settings.inputLimits.maxPlayers
            ) {
                peer.socket.close(CHANNEL_JOIN_CLOSE_CODES.retryLater, 'Room admission limit');
                return;
            }
            this.#host.authorizePlayerAt(peer.id, activation);
            this.#admissions.push({ playerId: peer.id, tick: activation });
        }
        peer.activation = activation;
        peer.admitted = true;
        this.#membership(reconnect ? 'online' : 'join', peer, activation);
        peer.waiting = null;
        if (
            !sendRaidMessage(peer, {
                type: 'start',
                group: this.#host.group,
                seed: this.#seed,
                tick: message.tick,
                admissions: this.#admissions,
                events: this.#events.filter((item) => item.tick >= message.tick),
                snapshot: message.snapshot,
                sequenceBase: peer.sequenceBase,
            })
        ) {
            peer.socket.close(CHANNEL_JOIN_CLOSE_CODES.retryLater, 'Checkpoint delivery failed');
            return;
        }
        for (const bytes of tail) if (!sendRaidStream(peer, bytes)) return;
        // A joining socket needs the same ordered prefix before it can receive a compact live seal.
        if (
            this.#sentOpenCommands.length &&
            !sendRaidStream(
                peer,
                encodeRegionCommands(this.#host.group.epoch, this.#sentOpenCommands),
            )
        )
            return;
        peer.streaming = true;
    }
    #receive(peer, data) {
        if (deliverRaidInput(peer, data)) return;
        const message = parseRaidControl(data);
        if (this.#recovery?.receive(peer, message)) return;
        switch (message.type) {
            case 'emote':
                relayRaidEmote(peer, message.packet, {
                    peers: this.#peers,
                    nextTick: this.#host?.nextTick,
                    limitTicks,
                    drainDeadline: this.#drainDeadline,
                    now: this.#now,
                });
                break;
            case 'hello':
                if (!peer.streaming && !peer.waiting) this.#hello(peer, message);
                break;
            case 'checkpoint':
                if (peer.streaming) this.#acceptSnapshot(peer, message);
                break;
            case 'leave': {
                const socket = peer.socket;
                this.#remove(peer, false);
                socket.close(1000, 'Left');
                break;
            }
            case 'finished':
                if (peer.streaming) this.#drain();
                break;
            case 'ping':
                sendRaidMessage(peer, { type: 'pong', at: message.at });
                break;
        }
    }

    #hello(peer, message) {
        if (!matchesMultiplayerVersion(RAID_COMPATIBILITY, message)) {
            peer.socket.close(CHANNEL_JOIN_CLOSE_CODES.versionMismatch, 'Version mismatch');
            return;
        }
        if (this.#joinClosed() || (peer.admitted && !this.#host)) return this.#rejectPending(peer);
        if (!peer.admitted) {
            if (!message.meta || JSON.stringify(message.meta).length > 8192)
                throw Error('Invalid participant metadata');
            peer.meta = message.meta;
        }
        if (this.#bootPending) {
            const socket = peer.socket;
            this.#bootPending.then(() => {
                if (peer.socket !== socket || peer.waiting || peer.streaming) return;
                if (!this.#host) this.#rejectPending(peer);
                else this.#requestSnapshot(peer);
            });
        } else if (!this.#host) this.#begin(peer);
        else this.#requestSnapshot(peer);
    }
    get size() {
        return [...this.#peers.values()].filter((p) => p.socket).length;
    }
    occupancy() {
        const playing = [...this.#peers.values()].filter(
            (p) => p.streaming && p.socket?.readyState === 1,
        ).length;
        return { playing, occupied: this.#seats.size };
    }
    reserve({ emptyBattle = false, playingOnly = false } = {}) {
        if (
            (emptyBattle && this.#host) ||
            (playingOnly && !this.#host) ||
            this.#joinClosed() ||
            (this.#recovery?.state?.members?.length ?? this.#admissions.length + 1) >=
                this.#network.settings.inputLimits.maxPlayers
        )
            return null;
        return this.#seats.reserve();
    }
    connect(socket, admission) {
        this.#connection.connect(socket, admission);
    }

    pulse(due = 1) {
        this.#connection.expire();
        if (!this.#host) return;
        if (this.#host.nextTick >= roundEndTicks) this.#drain();
        if (this.#drainDeadline !== null && this.#now() >= this.#drainDeadline) {
            for (const peer of this.#peers.values()) {
                peer.socket?.close(1000, 'Round ended');
                peer.socket = null;
            }
            this.#reset();
            return;
        }
        for (const peer of this.#peers.values()) {
            if (peer.streaming && peer.activation <= this.#host.nextTick) this.#attach(peer);
        }
        if (this.#recovery) this.#recovery.pulse(due).catch(() => {});
        else this.#streamPulse(due);
    }
    close() {
        for (const peer of this.#peers.values()) peer.socket?.close(1012, 'Room closed');
        this.#reset();
    }
}

// Local and Workers adapters spread this facade and override only connect.
export function createRaidRelay(options) {
    const room = new RaidRelayRoom(options);
    return {
        get size() {
            return room.size;
        },
        occupancy: () => room.occupancy(),
        reserve: (options) => room.reserve(options),
        connect: (socket, admission) => room.connect(socket, admission),
        pulse: (due) => room.pulse(due),
        close: () => room.close(),
    };
}

import {
    MultiplayerController,
    createRegionInputRelay,
    createRegionBatchJournal,
    encodeRegionCommands,
    encodeRegionCommandSeal,
} from '../../vendor/gamekit/multiplayer.js';
import { tickTime } from '../../vendor/gamekit/deterministic.js';
import { createChannelSeats } from '../../vendor/gamekit/game-server.js';
import {
    CHANNEL_JOIN_CLOSE_CODES,
    matchesMultiplayerVersion,
} from '../../vendor/gamekit/transport.js';
import {
    RAID_NETWORK_SETTINGS,
    RAID_CHANNELS,
    RAID_COMBAT_TPS,
    RAID_LIMIT_MS,
    RAID_LOOT_GRACE_MS,
    RAID_COMPATIBILITY,
    RAID_JOIN_LEAD_TICKS,
} from '../network-settings.js';

import { RAID_RELAY_CLOCK } from './relay-clock.js';
import {
    sendRaidMessage,
    sendRaidStream,
    relayRaidEmote,
    deliverRaidInput,
    parseRaidControl,
    bindRaidSocket,
} from './relay-wire.js';
const limitTicks = tickTime({ tickRate: RAID_COMBAT_TPS }).ceilTicks(RAID_LIMIT_MS);

const roundEndTicks = tickTime({ tickRate: RAID_COMBAT_TPS }).ceilTicks(
    RAID_LIMIT_MS + RAID_LOOT_GRACE_MS,
);

// Input-only room. Seats and ordered admission/commands share a single owner.
class RaidRelayRoom {
    #now;
    #uuid;
    #onDiagnostic;
    #createGroup;
    #onSeal;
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
    #generation = 0;
    #streamPulse = null;
    #cutoff = null;

    constructor({
        now = Date.now,
        uuid = () => crypto.randomUUID(),
        onDiagnostic = () => {},
        onSeal,
        createGroup = (playerId) => ({
            id: uuid(),
            epoch: 0,
            hostId: 'relay',
            hostKind: 'server',
            players: [playerId],
        }),
    } = {}) {
        this.#now = () => now();
        this.#uuid = () => uuid();
        this.#onDiagnostic = (event) => onDiagnostic(event);
        this.#createGroup = createGroup;
        this.#onSeal = onSeal;
        this.#seats = this.#makeSeats();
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
        if (this.#onSeal) queueMicrotask(() => this.#onSeal(bytes));
        const oldest = this.#journal.oldestTick ?? this.#host.nextTick;
        while (this.#events.length && this.#events[0].tick < oldest) this.#events.shift();
    }
    #membership(type, peer, tick = this.#host.nextTick) {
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
            if (p.waiting?.donor === peer.id) this.#requestSnapshot(p);
        }
    }
    #attach(peer) {
        if (!peer.socket || peer.detach || !this.#host.isPlayerActive(peer.id)) return;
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
        this.#seed = crypto.getRandomValues(new Uint32Array(1))[0];
        const group = this.#createGroup(peer.id);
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
    #requestSnapshot(peer) {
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
            deadline: this.#now() + RAID_CHANNELS.joinTimeoutMs,
        };
        sendRaidMessage(donor, { type: 'checkpoint-request', id: peer.waiting.id });
    }
    #acceptSnapshot(donor, message) {
        const peer = [...this.#peers.values()].find(
            (p) => p.waiting?.id === message.id && p.waiting.donor === donor.id,
        );
        if (!peer || !this.#host || !peer.socket) return;
        if (this.#joinClosed()) return this.#rejectPending(peer);
        if (
            !Number.isSafeInteger(message.tick) ||
            message.tick < 0 ||
            message.tick > this.#host.nextTick ||
            typeof message.snapshot !== 'string' ||
            message.snapshot.length > RAID_CHANNELS.snapshotBytes
        ) {
            peer.socket.close(1011, 'Invalid checkpoint');
            return;
        }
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
        if (this.#cutoff !== null) return;
        if (deliverRaidInput(peer, data)) return;
        const message = parseRaidControl(data);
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
        if (!this.#host) this.#begin(peer);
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
            this.#cutoff !== null ||
            (emptyBattle && this.#host) ||
            (playingOnly && !this.#host) ||
            this.#joinClosed() ||
            this.#admissions.length >= this.#network.settings.inputLimits.maxPlayers - 1
        )
            return null;
        return this.#seats.reserve();
    }
    connect(socket, admission) {
        if (this.#cutoff !== null) return socket.close(1012, 'Raid authority paused');
        const { ticket, resume = false } = admission ?? {};
        const seat = resume ? this.#seats.tryResume(ticket) : this.#seats.claim(ticket);
        if (seat?.status === 'already-connected') {
            socket.close(CHANNEL_JOIN_CLOSE_CODES.retryLater, 'Seat still connected');
            return;
        }
        if (!seat || seat.status === 'invalid-session') {
            socket.close(CHANNEL_JOIN_CLOSE_CODES.invalidSession, 'Invalid seat');
            return;
        }
        let peer = resume ? this.#peers.get(ticket) : null;
        if (resume && (!peer?.admitted || !this.#host || this.#joinClosed())) {
            this.#seats.disconnect(ticket, seat.connection, { hold: false });
            socket.close(CHANNEL_JOIN_CLOSE_CODES.invalidSession, 'Session expired');
            return;
        }
        if (!peer) {
            peer = {
                id: this.#uuid(),
                ticket,
                admitted: false,
                activation: 0,
                meta: null,
                emoteSent: 0,
                nextEmoteAt: -Infinity,
            };
            this.#peers.set(ticket, peer);
        }
        peer.socket = socket;
        // New HUD instances may start at sequence 1. Keep the seat's outbound order
        // and cooldown intact for players who stayed connected.
        peer.emoteReceived = 0;
        peer.connection = seat.connection;
        peer.sequenceBase = ++this.#generation * 1000000000;
        peer.streaming = false;
        peer.expires = this.#now() + RAID_CHANNELS.joinTimeoutMs;
        bindRaidSocket(socket, peer, seat.connection, {
            receive: (data) => this.#receive(peer, data),
            onDisconnect: () => this.#remove(peer, peer.admitted),
            onDiagnostic: this.#onDiagnostic,
            nextTick: () => this.#host?.nextTick,
        });
        sendRaidMessage(peer, {
            type: 'welcome',
            ...RAID_COMPATIBILITY,
            playerId: peer.id,
            ticket,
            channel: admission.channel,
        });
    }
    #expirePeers() {
        for (const peer of [...this.#peers.values()]) {
            if (
                peer.socket &&
                !peer.streaming &&
                (peer.waiting?.deadline ?? peer.expires) <= this.#now()
            ) {
                peer.socket.close(CHANNEL_JOIN_CLOSE_CODES.retryLater, 'Join timeout');
            }
            if (!peer.socket && peer.expires <= this.#now()) {
                if (this.#host && peer.admitted)
                    this.#membership('leave', peer, Math.max(this.#host.nextTick, peer.activation));
                this.#peers.delete(peer.ticket);
            }
        }
    }
    pulse(due = 1) {
        if (this.#cutoff !== null) return;
        this.#expirePeers();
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
        this.#streamPulse(due);
    }
    pauseForCutover() {
        if (!this.#host || this.#cutoff !== null) return null;
        this.#cutoff = this.#host.nextTick;
        return this.#cutoff;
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
        pauseForCutover: () => room.pauseForCutover(),
        close: () => room.close(),
    };
}

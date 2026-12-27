import {
    createRegionInputRelay,
    createRegionBatchJournal,
} from '../../vendor/gamekit/multiplayer.js';
import {
    MultiplayerController,
    encodeRegionCommands,
    encodeRegionCommandSeal,
} from '../../vendor/gamekit/multiplayer.js';
import * as gameServer from '../../vendor/gamekit/game-server.js';
import {
    CHANNEL_JOIN_CLOSE_CODES,
    matchesMultiplayerVersion,
} from '../../vendor/gamekit/transport.js';
import {
    RAID_NETWORK_SETTINGS,
    RAID_SEQUENCE_STRIDE,
    RAID_CHANNELS,
    RAID_COMPATIBILITY,
    RAID_JOIN_LEAD_TICKS,
} from '../network-settings.js';

import { RAID_RELAY_CLOCK } from './relay-clock.js';
import { RaidPeerRoster } from './raid-relay-checkpoint-start.js';
import { captureRaidCutover, prepareRaidCutover } from './raid-relay-recovery.js';
import { RaidRelayPeer } from './relay-wire.js';
import { limitTicks, roundEndTicks, RaidSeatPolicy } from './relay-facade.js';

// Input-only room. Seats and ordered admission/commands share a single owner.
export class RaidRelayRoom {
    #now;
    #uuid;
    #onDiagnostic;
    #createGroup;
    #onSeal;
    #commandPort;
    #clock;
    #network = new MultiplayerController(RAID_NETWORK_SETTINGS);
    #seats;
    #partyRoom = false;
    #peers = new RaidPeerRoster();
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
    #cutoffCapture = null;
    #recoverCheckpoint = null;

    constructor({
        now = Date.now,
        uuid = () => crypto.randomUUID(),
        onDiagnostic = () => {},
        onSeal,
        commandPort = null,
        clock = RAID_RELAY_CLOCK,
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
        this.#commandPort = commandPort;
        this.#clock = clock;
        this.#seats = gameServer.createChannelSeats(this.#seatOptions());
    }

    #commandJournal(callbacks) {
        const relay = createRegionInputRelay({ host: this.#host, ...callbacks });
        const journal = createRegionBatchJournal({
            group: this.#host.group,
            maxTicks: RAID_CHANNELS.journalTicks,
            maxPackets: RAID_CHANNELS.journalTicks,
            maxBytes: RAID_CHANNELS.snapshotBytes,
        });
        return { relay, journal };
    }

    #seatOptions() {
        return RaidSeatPolicy.seatOptions(this.#network.settings.capacity, this.#now, this.#uuid);
    }
    #broadcast(message) {
        for (const peer of this.#peers.values())
            if (peer.streaming) {
                if (message instanceof Uint8Array) peer.stream(message);
                else peer.send(message);
            }
    }
    #flushCommands() {
        if (!this.#commandsToSend.length) return;
        this.#peers.broadcast(
            this.#host,
            this.#commandPort,
            'open',
            encodeRegionCommands(this.#host.group.epoch, this.#commandsToSend),
            this.#commandsToSend,
        );
        for (const command of this.#commandsToSend) this.#sentOpenCommands.push(command);
        this.#commandsToSend.length = 0;
    }
    #seal() {
        const { packet, bytes } = this.#relay.publish(this.#host.nextTick + 1, {
            broadcast: false,
        });
        this.#journal.append(packet, bytes);
        this.#peers.broadcast(
            this.#host,
            this.#commandPort,
            'seal',
            encodeRegionCommandSeal(
                packet.epoch,
                packet.fromTick,
                packet.toTick,
                packet.commands.length,
            ),
            packet,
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
    #drain() {
        if (this.#drainDeadline !== null) return;
        this.#drainDeadline = this.#now() + RAID_CHANNELS.reconnectMs;
        this.#onDiagnostic({ type: 'finished', tick: this.#host?.nextTick });
        for (const peer of this.#peers.values()) if (!peer.streaming) peer.rejectPending();
    }
    #reset({ closing = false } = {}) {
        if (closing || this.#partyRoom || this.#recoverCheckpoint)
            this.#seats = gameServer.createChannelSeats(this.#seatOptions());
        else this.#peers.releaseRoundSeats(this.#seats);
        this.#relay?.close();
        this.#commandPort?.reset?.();
        this.#host = this.#relay = this.#journal = null;
        this.#admissions.length = this.#events.length = 0;
        this.#commandsToSend.length = this.#sentOpenCommands.length = 0;
        this.#streamPulse = null;
        this.#drainDeadline = null;
        this.#cutoff = this.#cutoffCapture = this.#recoverCheckpoint = null;
        this.#peers.clear();
    }
    #remove(peer, hold) {
        if (!peer.socket || this.#cutoff !== null) return;
        peer.detachSeat(hold, {
            peers: this.#peers,
            seats: this.#seats,
            host: this.#host,
            now: this.#now,
            commandPort: this.#commandPort,
            membership: (...args) => this.#membership(...args),
        });
        this.#peers.afterRemoval(peer, {
            host: this.#host,
            recoverable: Boolean(this.#recoverCheckpoint),
            rejectPending: (peer) => peer.rejectPending(),
            reset: () => this.#reset(),
            joinClosed: () => this.#joinClosed(),
            requestSnapshot: (item) => this.#requestSnapshot(item),
        });
    }
    #attach(peer) {
        if (!peer.socket || peer.detach || !this.#host.isPlayerActive(peer.id)) return;
        this.#commandPort?.seatActivated?.(peer, {
            group: this.#host.group,
            playerIndex: this.#host.playerIndex(peer.id),
        });
        peer.attachTo(this.#relay);
    }
    #installInputRelay() {
        this.#streamPulse = this.#clock.createPulse({
            forwardInputs: () => this.#flushCommands(),
            sealTick: () => this.#seal(),
        });
        const { relay, journal } = this.#commandJournal({
            onReservedCommand: (command) => {
                if (!this.#commandPort?.acceptProvisional?.(command, this.#host.group.epoch))
                    this.#commandsToSend.push(command);
            },
            onPeerError: (_error, id) =>
                [...this.#peers.values()]
                    .find((peer) => peer.id === id)
                    ?.socket?.close(1011, 'Input relay error'),
        });
        this.#relay = relay;
        this.#journal = journal;
    }
    #begin(peer) {
        this.#seed = crypto.getRandomValues(new Uint32Array(1))[0];
        this.#host = this.#network.createHost({ group: this.#createGroup(peer.id) });
        this.#installInputRelay();
        this.#onDiagnostic({ type: 'start' });
        const event = { type: 'join', playerId: peer.id, tick: 0, meta: peer.meta };
        this.#events.push(event);
        peer.startLocal(this.#host.group, this.#seed, event);
        this.#commandPort?.startLocal(peer);
        this.#attach(peer);
    }
    #requestSnapshot(peer) {
        peer.requestSnapshot(this.#peers, this.#now, this.#uuid, (item) =>
            this.#recoverCheckpoint
                ? item.socket?.close(1012, 'Recovered raid has no exact checkpoint donor')
                : item.rejectPending(),
        );
    }
    #acceptSnapshot(donor, message) {
        const peer = [...this.#peers.values()].find(
            (p) => p.waiting?.id === message.id && p.waiting.donor === donor.id,
        );
        if (!peer) return;
        this.#startFromCheckpoint(peer, message);
    }
    #startFromCheckpoint(peer, message) {
        return peer.startCheckpoint(message, {
            host: this.#host,
            journal: this.#journal,
            admissions: this.#admissions,
            events: this.#events,
            seed: this.#seed,
            sentOpenCommands:
                this.#commandPort?.checkpointProvisional?.(this.#sentOpenCommands) ??
                this.#sentOpenCommands,
            commandPort: this.#commandPort,
            maxPlayers: this.#network.settings.inputLimits.maxPlayers,
            joinClosed: () => this.#joinClosed(),
            rejectPending: (peer) => peer.rejectPending(),
            onDiagnostic: this.#onDiagnostic,
            membership: (...args) => this.#membership(...args),
        });
    }
    #receive(peer, data) {
        if (this.#cutoff !== null) {
            if (typeof data === 'string') this.#cutoffCapture?.(peer, RaidRelayPeer.parse(data));
            return;
        }
        if (peer.inputFrame(data)) return;
        const message = RaidRelayPeer.parse(data);
        if (
            this.#commandPort?.receive?.(peer, message, (reply) => peer.send(reply), {
                group: this.#host?.group,
                boundary: this.#host?.nextTick,
            })
        )
            return;
        switch (message.type) {
            case 'emote':
                peer.emote(message.packet, {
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
                peer.send(
                    this.#commandPort?.pong(message.at, this.#host) ?? {
                        type: 'pong',
                        at: message.at,
                    },
                );
                break;
        }
    }

    #hello(peer, message) {
        peer.hello(message, {
            validVersion: (data) => matchesMultiplayerVersion(RAID_COMPATIBILITY, data),
            reject: () => peer.rejectPending(),
            closed: this.#joinClosed(),
            live: Boolean(this.#host),
            begin: () => this.#begin(peer),
            snapshot: () =>
                RaidRelayPeer.canServeCheckpoint(this.#recoverCheckpoint, this.#host, this.#journal)
                    ? this.#startFromCheckpoint(peer, this.#recoverCheckpoint)
                    : this.#requestSnapshot(peer),
        });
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
    cancelReservation(ticket) {
        return this.#cutoff === null && this.#seats.cancel(ticket);
    }
    reserve({ emptyBattle = false, playingOnly = false, partySize } = {}) {
        if (partySize !== undefined && !RaidSeatPolicy.validPartySize(partySize)) return null;
        if (
            this.#cutoff !== null ||
            (emptyBattle && this.#host) ||
            (playingOnly && !this.#host) ||
            this.#joinClosed() ||
            this.#admissions.length + (partySize ?? 1) >
                this.#network.settings.inputLimits.maxPlayers - 1
        )
            return null;
        if (!partySize) return this.#seats.reserve();
        const lease = this.#seats.reserveParty(partySize);
        if (lease) this.#partyRoom = true;
        return lease;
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
        if (admission.party) this.#partyRoom = true;
        let peer = resume ? this.#peers.get(ticket) : null;
        if (resume && (!peer?.admitted || !this.#host || this.#joinClosed())) {
            this.#seats.disconnect(ticket, seat.connection, { hold: false });
            socket.close(CHANNEL_JOIN_CLOSE_CODES.invalidSession, 'Session expired');
            return;
        }
        if (!peer) {
            peer = RaidRelayPeer.fresh(this.#uuid(), ticket);
            this.#peers.set(ticket, peer);
        }
        // New input connection resets inbound order, while outbound emote order/cooldown survive.
        peer.reconnect(
            socket,
            seat.connection,
            ++this.#generation * RAID_SEQUENCE_STRIDE,
            this.#now() + RAID_CHANNELS.joinTimeoutMs,
        );
        peer.listen(socket, seat.connection, {
            receive: (data) => this.#receive(peer, data),
            onDisconnect: () => this.#remove(peer, peer.admitted),
            onDiagnostic: this.#onDiagnostic,
            nextTick: () => this.#host?.nextTick,
        });
        peer.welcome(admission);
    }
    pulse(due = 1) {
        if (this.#cutoff !== null) return;
        this.#peers.expire({
            host: this.#host,
            now: this.#now,
            membership: (...args) => this.#membership(...args),
        });
        if (!this.#host) return;
        if (this.#recoverCheckpoint && ![...this.#peers.values()].some((peer) => peer.streaming))
            return;
        if (this.#host.nextTick >= roundEndTicks) this.#drain();
        if (this.#drainDeadline !== null && this.#now() >= this.#drainDeadline) {
            for (const peer of this.#peers.values()) {
                peer.socket?.close(1000, 'Round ended');
                peer.clearSocket();
            }
            this.#reset();
            return;
        }
        for (const peer of this.#peers.values()) {
            if (peer.streaming && peer.activation <= this.#host.nextTick) this.#attach(peer);
        }
        this.#streamPulse(due);
    }
    async stageRecovery(boundary, nextEpoch, capsule, snapshotHash) {
        if (this.#host) throw Error('Cannot overwrite a live room');
        const state = await prepareRaidCutover({
            boundary,
            nextEpoch,
            capsule,
            snapshotHash,
            settings: this.#network.settings,
            seatOptions: this.#seatOptions(),
        });
        this.#host = state.host;
        this.#seats = state.seats;
        this.#peers = state.peers;
        this.#seed = state.seed;
        this.#generation = state.generation;
        this.#admissions = state.admissions;
        this.#events = state.events;
        this.#recoverCheckpoint = state.checkpoint;
        this.#commandsToSend = state.commands;
        this.#installInputRelay();
        return state.worldHash;
    }
    pauseForCutover({ leave = false } = {}) {
        if (this.#cutoff !== null) return null;
        const capture = captureRaidCutover({
            host: this.#host,
            seats: this.#seats,
            leave,
            drain: this.#drainDeadline,
            peers: this.#peers,
            seed: this.#seed,
            generation: this.#generation,
            admissions: this.#admissions,
            events: this.#events,
            nonce: this.#uuid,
        });
        if (capture) {
            this.#cutoff = capture.through;
            this.#cutoffCapture = capture.accept;
        }
        return capture;
    }
    close() {
        for (const peer of this.#peers.values()) peer.socket?.close(1012, 'Room closed');
        this.#reset({ closing: true });
    }
}

export function createRaidRelay(options) {
    return new RaidRelayRoom(options);
}

/** GameKit room port whose connect(socket) reads the reservation carried by the adapter. */
export class AdmittedRaidRoom extends RaidRelayRoom {
    #read;
    constructor(read, options) {
        super(options);
        this.#read = read;
    }
    connect(socket) {
        return super.connect(socket, this.#read(socket));
    }
}

import {
    MultiplayerController,
    createRegionInputRelay,
    createRegionBatchJournal,
    encodeRegionCommands,
    encodeRegionCommandSeal,
} from '../src/vendor/gamekit/multiplayer.js';
import { tickTime } from '../src/vendor/gamekit/deterministic.js';
import { DEFAULT_EMOTES, isEmotePacket } from '../src/vendor/gamekit/emotes.js';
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
    RAID_COMPATIBILITY,
    RAID_JOIN_LEAD_TICKS,
    RAID_RESPONSE_HZ,
    RAID_SEAL_MS,
    nextRaidSealTick,
} from '../src/raid/network-settings.js';

const responseTime = tickTime({ tickRate: RAID_RESPONSE_HZ });
const limitTicks = tickTime({ tickRate: RAID_COMBAT_TPS }).ceilTicks(RAID_LIMIT_MS);

// Input-only room. The relay owns seats, ordered admission events, and sealed input.
// Checkpoints are opaque client bytes (JSON text); no game simulation runs here.
export function createRaidRelay({
    now = Date.now,
    uuid = () => crypto.randomUUID(),
    onDiagnostic = () => {},
} = {}) {
    const network = new MultiplayerController(RAID_NETWORK_SETTINGS);
    const makeSeats = () =>
        createChannelSeats({
            capacity: network.settings.capacity,
            reconnectMs: RAID_CHANNELS.reconnectMs,
            reservationMs: RAID_CHANNELS.reservationMs,
            now,
            token: uuid,
        });
    let seats = makeSeats();
    const peers = new Map();
    const admissions = [];
    const events = [];
    const commandsToSend = [];
    const sentOpenCommands = [];
    let host = null;
    let relay = null;
    let journal = null;
    let seed = 0;
    let drainDeadline = null;
    let generation = 0;
    let sealClock = 0;

    function send(peer, data) {
        const socket = peer.socket;
        if (!socket || socket.readyState !== 1) return false;
        try {
            if (socket.bufferedAmount > RAID_CHANNELS.snapshotBytes * 2) {
                socket.close(CHANNEL_JOIN_CLOSE_CODES.retryLater, 'Backpressure');
                return false;
            }
            socket.send(
                typeof data === 'string' || data instanceof Uint8Array
                    ? data
                    : JSON.stringify(data),
            );
            return true;
        } catch {
            return false;
        }
    }
    function broadcast(message) {
        for (const peer of peers.values()) if (peer.streaming) send(peer, message);
    }
    // Cosmetic control frames are never journalled, replayed, or sent back to the author.
    function relayEmote(peer, bytes) {
        if (
            !peer.streaming ||
            peer.activation > host.nextTick ||
            drainDeadline !== null ||
            host.nextTick >= limitTicks ||
            !Array.isArray(bytes) ||
            bytes.length !== 12 ||
            !bytes.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)
        )
            return;
        const packet = Uint8Array.from(bytes);
        if (!isEmotePacket(packet) || !DEFAULT_EMOTES.some((item) => item.id === packet[3])) return;
        const view = new DataView(packet.buffer);
        const sequence = view.getUint32(8);
        if (view.getUint32(4) !== 0 || sequence <= peer.emoteReceived) return;
        // Consume even rate-limited packets. A retry cannot play the same gesture later.
        peer.emoteReceived = sequence;
        const at = now();
        if (at < peer.nextEmoteAt) return;
        peer.nextEmoteAt = at + 500;
        view.setUint32(8, ++peer.emoteSent);
        const reaction = JSON.stringify({ type: 'emote', senderId: peer.id, packet: [...packet] });
        for (const other of peers.values()) {
            if (
                other === peer ||
                !other.streaming ||
                other.activation > host.nextTick ||
                other.socket?.bufferedAmount > 0
            )
                continue;
            send(other, reaction);
        }
    }
    function sendStream(peer, bytes) {
        if (send(peer, bytes)) return true;
        peer.socket?.close(1011, 'Input stream unavailable');
        return false;
    }
    function broadcastStream(bytes) {
        for (const peer of peers.values()) if (peer.streaming) sendStream(peer, bytes);
    }
    function flushCommands() {
        if (!commandsToSend.length) return;
        broadcastStream(encodeRegionCommands(host.group.epoch, commandsToSend));
        for (const command of commandsToSend) sentOpenCommands.push(command);
        commandsToSend.length = 0;
    }
    function seal() {
        const { packet, bytes } = relay.publish(nextRaidSealTick(host.nextTick), {
            broadcast: false,
        });
        journal.append(packet, bytes);
        broadcastStream(
            encodeRegionCommandSeal(
                packet.epoch,
                packet.fromTick,
                packet.toTick,
                packet.commands.length,
            ),
        );
        let remaining = 0;
        for (const command of sentOpenCommands) {
            if (command.tick >= packet.toTick) sentOpenCommands[remaining++] = command;
        }
        sentOpenCommands.length = remaining;
        const oldest = journal.oldestTick ?? host.nextTick;
        while (events.length && events[0].tick < oldest) events.shift();
    }
    function membership(type, peer, tick = host.nextTick) {
        const event = { type, playerId: peer.id, tick };
        if (type === 'join') event.meta = peer.meta;
        events.push(event);
        broadcast({ type: 'membership', event });
        return event;
    }
    function joinClosed() {
        return (
            drainDeadline !== null || (host && host.nextTick + RAID_JOIN_LEAD_TICKS >= limitTicks)
        );
    }
    function rejectPending(peer) {
        peer.waiting = null;
        peer.socket?.close(
            peer.admitted
                ? CHANNEL_JOIN_CLOSE_CODES.invalidSession
                : CHANNEL_JOIN_CLOSE_CODES.retryLater,
            'Round ended',
        );
    }
    function drain() {
        if (drainDeadline !== null) return;
        drainDeadline = now() + RAID_CHANNELS.reconnectMs;
        onDiagnostic({ type: 'finished', tick: host?.nextTick });
        for (const peer of peers.values()) if (!peer.streaming) rejectPending(peer);
    }
    function reset() {
        relay?.close();
        host = relay = journal = null;
        admissions.length = events.length = 0;
        commandsToSend.length = sentOpenCommands.length = 0;
        sealClock = 0;
        drainDeadline = null;
        peers.clear();
        seats = makeSeats();
    }
    function remove(peer, hold) {
        if (!peer.socket) return;
        peer.detach?.();
        peer.detach = null;
        peer.streaming = false;
        peer.waiting = null;
        peer.socket = null;
        seats.disconnect(peer.ticket, peer.connection, { hold });
        if (host && peer.admitted) {
            membership(hold ? 'offline' : 'leave', peer, Math.max(host.nextTick, peer.activation));
        }
        peer.expires = hold ? now() + RAID_CHANNELS.reconnectMs : 0;
        if (!hold) peers.delete(peer.ticket);
        if (host && ![...peers.values()].some((p) => p.socket && p.streaming)) {
            // No live replica can donate a checkpoint. This is a nonpersistent room.
            for (const p of peers.values()) {
                rejectPending(p);
                p.socket = null;
            }
            reset();
        } else if (host && !joinClosed()) {
            for (const p of peers.values()) {
                if (p.waiting?.donor === peer.id) requestSnapshot(p);
            }
        }
    }
    function attach(peer) {
        if (!peer.socket || peer.detach || !host.isPlayerActive(peer.id)) return;
        peer.detach = relay.attach(peer.id, {
            send: (bytes) => send(peer, bytes),
            subscribe(listener) {
                peer.input = listener;
                return () => {
                    peer.input = null;
                };
            },
        });
    }
    function begin(peer) {
        seed = crypto.getRandomValues(new Uint32Array(1))[0];
        const group = {
            id: uuid(),
            epoch: 0,
            hostId: 'relay',
            hostKind: 'server',
            players: [peer.id],
        };
        host = network.createHost({ group });
        relay = createRegionInputRelay({
            host,
            onReservedCommand(command) {
                commandsToSend.push(command);
            },
            onPeerError(_error, id) {
                const p = [...peers.values()].find((item) => item.id === id);
                p?.socket?.close(1011, 'Input relay error');
            },
        });
        journal = createRegionBatchJournal({
            group: host.group,
            maxTicks: RAID_CHANNELS.journalTicks,
            maxPackets: RAID_CHANNELS.journalTicks,
            maxBytes: RAID_CHANNELS.snapshotBytes,
        });
        onDiagnostic({ type: 'start' });
        const event = { type: 'join', playerId: peer.id, tick: 0, meta: peer.meta };
        events.push(event);
        peer.admitted = true;
        peer.activation = 0;
        send(peer, {
            type: 'start',
            group: host.group,
            seed,
            tick: 0,
            admissions: [],
            events: [event],
            snapshot: null,
            sequenceBase: peer.sequenceBase,
        });
        peer.streaming = true;
        attach(peer);
    }
    function requestSnapshot(peer) {
        const donor = [...peers.values()].find(
            (p) => p !== peer && p.streaming && p.socket?.readyState === 1 && p.admitted,
        );
        if (!donor) {
            rejectPending(peer);
            return;
        }
        peer.waiting = {
            id: uuid(),
            donor: donor.id,
            deadline: now() + RAID_CHANNELS.joinTimeoutMs,
        };
        send(donor, {
            type: 'checkpoint-request',
            id: peer.waiting.id,
            oldestTick: journal.oldestTick ?? host.nextTick,
        });
    }
    function acceptSnapshot(donor, message) {
        const peer = [...peers.values()].find(
            (p) => p.waiting?.id === message.id && p.waiting.donor === donor.id,
        );
        if (!peer || !host || !peer.socket) return;
        if (joinClosed()) return rejectPending(peer);
        if (
            !Number.isSafeInteger(message.tick) ||
            message.tick < 0 ||
            message.tick > host.nextTick ||
            typeof message.snapshot !== 'string' ||
            message.snapshot.length > RAID_CHANNELS.snapshotBytes
        ) {
            peer.socket.close(1011, 'Invalid checkpoint');
            return;
        }
        const tail = message.tick === host.nextTick ? [] : journal.readFrom(message.tick);
        onDiagnostic({
            type: 'checkpoint',
            tick: message.tick,
            hostTick: host.nextTick,
            tail: tail?.length,
        });
        if (!tail) {
            peer.socket.close(CHANNEL_JOIN_CLOSE_CODES.retryLater, 'Checkpoint too old');
            return;
        }
        const reconnect = peer.admitted;
        const activation = host.nextTick + RAID_JOIN_LEAD_TICKS;
        if (!reconnect) {
            if (
                admissions.length + host.group.players.length >=
                network.settings.inputLimits.maxPlayers
            ) {
                peer.socket.close(CHANNEL_JOIN_CLOSE_CODES.retryLater, 'Room admission limit');
                return;
            }
            host.authorizePlayerAt(peer.id, activation);
            admissions.push({ playerId: peer.id, tick: activation });
        }
        peer.activation = activation;
        peer.admitted = true;
        membership(reconnect ? 'online' : 'join', peer, activation);
        peer.waiting = null;
        if (
            !send(peer, {
                type: 'start',
                group: host.group,
                seed,
                tick: message.tick,
                admissions,
                events: events.filter((item) => item.tick >= message.tick),
                snapshot: message.snapshot,
                sequenceBase: peer.sequenceBase,
            })
        ) {
            peer.socket.close(CHANNEL_JOIN_CLOSE_CODES.retryLater, 'Checkpoint delivery failed');
            return;
        }
        for (const bytes of tail) if (!sendStream(peer, bytes)) return;
        // A joining socket needs the same ordered prefix before it can receive a compact live seal.
        if (
            sentOpenCommands.length &&
            !sendStream(peer, encodeRegionCommands(host.group.epoch, sentOpenCommands))
        )
            return;
        peer.streaming = true;
    }
    function receive(peer, data) {
        if (typeof data !== 'string') {
            if (peer.input && peer.streaming)
                peer.input(data instanceof Uint8Array ? data : new Uint8Array(data));
            return;
        }
        if (data.length > RAID_CHANNELS.snapshotBytes * 2) throw Error('Frame too large');
        const message = JSON.parse(data);
        if (message.type === 'emote') {
            relayEmote(peer, message.packet);
        } else if (message.type === 'hello' && !peer.streaming && !peer.waiting) {
            if (!matchesMultiplayerVersion(RAID_COMPATIBILITY, message)) {
                peer.socket.close(CHANNEL_JOIN_CLOSE_CODES.versionMismatch, 'Version mismatch');
                return;
            }
            if (joinClosed() || (peer.admitted && !host)) return rejectPending(peer);
            if (!peer.admitted) {
                if (!message.meta || JSON.stringify(message.meta).length > 8192)
                    throw Error('Invalid participant metadata');
                peer.meta = message.meta;
            }
            if (!host) begin(peer);
            else requestSnapshot(peer);
        } else if (message.type === 'checkpoint' && peer.streaming) {
            acceptSnapshot(peer, message);
        } else if (message.type === 'leave') {
            const socket = peer.socket;
            remove(peer, false);
            socket.close(1000, 'Left');
        } else if (message.type === 'finished' && peer.streaming) {
            drain();
        } else if (message.type === 'ping') {
            send(peer, { type: 'pong', at: message.at });
        }
    }

    return {
        get size() {
            return [...peers.values()].filter((p) => p.socket).length;
        },
        occupancy() {
            const playing = [...peers.values()].filter(
                (p) => p.streaming && p.socket?.readyState === 1,
            ).length;
            return { playing, occupied: seats.size };
        },
        reserve({ emptyBattle = false, playingOnly = false } = {}) {
            if (
                (emptyBattle && host) ||
                (playingOnly && !host) ||
                joinClosed() ||
                admissions.length >= network.settings.inputLimits.maxPlayers - 1
            )
                return null;
            return seats.reserve();
        },
        connect(socket, admission) {
            const { ticket, resume = false } = admission ?? {};
            const seat = resume ? seats.tryResume(ticket) : seats.claim(ticket);
            if (seat?.status === 'already-connected') {
                socket.close(CHANNEL_JOIN_CLOSE_CODES.retryLater, 'Seat still connected');
                return;
            }
            if (!seat || seat.status === 'invalid-session') {
                socket.close(CHANNEL_JOIN_CLOSE_CODES.invalidSession, 'Invalid seat');
                return;
            }
            let peer = resume ? peers.get(ticket) : null;
            if (resume && (!peer?.admitted || !host || joinClosed())) {
                seats.disconnect(ticket, seat.connection, { hold: false });
                socket.close(CHANNEL_JOIN_CLOSE_CODES.invalidSession, 'Session expired');
                return;
            }
            if (!peer) {
                peer = {
                    id: uuid(),
                    ticket,
                    admitted: false,
                    activation: 0,
                    meta: null,
                    emoteSent: 0,
                    nextEmoteAt: -Infinity,
                };
                peers.set(ticket, peer);
            }
            peer.socket = socket;
            // New HUD instances may start at sequence 1. Keep the seat's outbound order
            // and cooldown intact for players who stayed connected.
            peer.emoteReceived = 0;
            peer.connection = seat.connection;
            peer.sequenceBase = ++generation * 1000000000;
            peer.streaming = false;
            peer.expires = now() + RAID_CHANNELS.joinTimeoutMs;
            const connection = seat.connection;
            socket.addEventListener('message', (event) => {
                if (peer.connection !== connection || peer.socket !== socket) return;
                try {
                    receive(peer, event.data);
                } catch (error) {
                    onDiagnostic({ type: 'invalid', message: error.message });
                    socket.close(1008, 'Invalid message');
                }
            });
            socket.addEventListener('close', (event) => {
                onDiagnostic({
                    type: 'close',
                    code: event.code,
                    reason: event.reason,
                    tick: host?.nextTick,
                    admitted: peer.admitted,
                });
                if (peer.connection === connection && peer.socket === socket)
                    remove(peer, peer.admitted);
            });
            socket.addEventListener('error', () => socket.close(1011, 'Connection error'));
            send(peer, {
                type: 'welcome',
                ...RAID_COMPATIBILITY,
                playerId: peer.id,
                ticket,
                channel: admission.channel,
            });
        },
        pulse(due = 1) {
            for (const peer of [...peers.values()]) {
                if (
                    peer.socket &&
                    !peer.streaming &&
                    (peer.waiting?.deadline ?? peer.expires) <= now()
                ) {
                    peer.socket.close(CHANNEL_JOIN_CLOSE_CODES.retryLater, 'Join timeout');
                }
                if (!peer.socket && peer.expires <= now()) {
                    if (host && peer.admitted)
                        membership('leave', peer, Math.max(host.nextTick, peer.activation));
                    peers.delete(peer.ticket);
                }
            }
            if (!host) return;
            if (host.nextTick >= limitTicks) drain();
            if (drainDeadline !== null && now() >= drainDeadline) {
                for (const peer of peers.values()) {
                    peer.socket?.close(1000, 'Round ended');
                    peer.socket = null;
                }
                reset();
                return;
            }
            for (const peer of peers.values()) {
                if (peer.streaming && peer.activation <= host.nextTick) attach(peer);
            }
            flushCommands();
            for (let i = 0; i < due; i++) {
                sealClock = responseTime.every(sealClock, RAID_SEAL_MS, seal);
            }
        },
        close() {
            for (const peer of peers.values()) peer.socket?.close(1012, 'Room closed');
            reset();
        },
    };
}

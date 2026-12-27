import { encodeRegionCommands } from '../../vendor/gamekit/multiplayer.js';
import { DEFAULT_EMOTES, isEmotePacket } from '../../vendor/gamekit/emotes.js';
import { CHANNEL_JOIN_CLOSE_CODES } from '../../vendor/gamekit/transport.js';
import { RAID_CHANNELS, RAID_COMPATIBILITY, RAID_JOIN_LEAD_TICKS } from '../network-settings.js';

export class RaidRelayPeer {
    constructor(fields) {
        Object.assign(this, fields);
    }
    startCheckpoint(message, room) {
        if (!room.host || !this.socket) return;
        if (room.joinClosed()) return room.rejectPending(this);
        if (
            !Number.isSafeInteger(message.tick) ||
            message.tick < 0 ||
            message.tick > room.host.nextTick ||
            typeof message.snapshot !== 'string' ||
            message.snapshot.length > RAID_CHANNELS.snapshotBytes
        ) {
            this.socket.close(1011, 'Invalid checkpoint');
            return;
        }
        const tail = message.tick === room.host.nextTick ? [] : room.journal.readFrom(message.tick);
        room.onDiagnostic({
            type: 'checkpoint',
            tick: message.tick,
            hostTick: room.host.nextTick,
            tail: tail?.length,
        });
        if (!tail) {
            this.socket.close(CHANNEL_JOIN_CLOSE_CODES.retryLater, 'Checkpoint too old');
            return;
        }
        const reconnect = this.admitted;
        const activation = room.host.nextTick + RAID_JOIN_LEAD_TICKS;
        if (!reconnect) {
            if (room.admissions.length + room.host.group.players.length >= room.maxPlayers) {
                this.socket.close(CHANNEL_JOIN_CLOSE_CODES.retryLater, 'Room admission limit');
                return;
            }
            room.host.authorizePlayerAt(this.id, activation);
            room.admissions.push({ playerId: this.id, tick: activation });
        }
        this.activation = activation;
        this.admitted = true;
        room.membership(reconnect ? 'online' : 'join', this, activation);
        this.waiting = null;
        if (
            !this.send({
                type: 'start',
                group: room.host.group,
                seed: room.seed,
                tick: message.tick,
                admissions: room.admissions,
                events: room.events.filter((item) => item.tick >= message.tick),
                snapshot: message.snapshot,
                sequenceBase: this.sequenceBase,
            })
        ) {
            this.socket.close(CHANNEL_JOIN_CLOSE_CODES.retryLater, 'Checkpoint delivery failed');
            return;
        }
        for (const bytes of tail) if (!this.stream(bytes)) return;
        // A joining socket needs the same ordered prefix before it can receive a compact live seal.
        if (
            room.sentOpenCommands.length &&
            !this.stream(encodeRegionCommands(room.host.group.epoch, room.sentOpenCommands))
        )
            return;
        this.streaming = true;
        room.commandPort?.startGuest(this, room.host.group, room.host.nextTick, (packet) =>
            this.send(packet),
        );
    }
    requestSnapshot(peers, now, uuid, reject) {
        const donor = [...peers.values()].find(
            (p) => p !== this && p.streaming && p.socket?.readyState === 1 && p.admitted,
        );
        if (!donor) {
            reject(this);
            return;
        }
        this.waiting = {
            id: uuid(),
            donor: donor.id,
            deadline: now() + RAID_CHANNELS.joinTimeoutMs,
        };
        donor.send({ type: 'checkpoint-request', id: this.waiting.id });
    }
    detachSeat(hold, { commandPort, seats, host, now, membership, peers }) {
        this.detach?.();
        this.detach = null;
        this.streaming = false;
        this.waiting = null;
        commandPort?.detach?.(this.socket);
        this.socket = null;
        seats.disconnect(this.ticket, this.connection, { hold });
        if (host && this.admitted)
            membership(hold ? 'offline' : 'leave', this, Math.max(host.nextTick, this.activation));
        this.expires = hold ? now() + RAID_CHANNELS.reconnectMs : 0;
        if (!hold) peers.delete(this.ticket);
    }
    static fresh(id, ticket) {
        return new RaidRelayPeer({
            id,
            ticket,
            admitted: false,
            activation: 0,
            meta: null,
            emoteSent: 0,
            nextEmoteAt: -Infinity,
        });
    }
    reconnect(socket, connection, sequenceBase, expires) {
        this.socket = socket;
        this.emoteReceived = 0;
        this.connection = connection;
        this.sequenceBase = sequenceBase;
        this.streaming = false;
        this.expires = expires;
    }
    attachTo(relay) {
        this.detach = relay.attach(this.id, {
            send: (bytes) => this.send(bytes),
            subscribe: (listener) => {
                this.input = listener;
                return () => {
                    this.input = null;
                };
            },
        });
    }
    startLocal(group, seed, event) {
        this.admitted = true;
        this.activation = 0;
        this.send({
            type: 'start',
            group: group,
            seed: seed,
            tick: 0,
            admissions: [],
            events: [event],
            snapshot: null,
            sequenceBase: this.sequenceBase,
        });
        this.streaming = true;
    }
    clearSocket() {
        this.socket = null;
    }
    static canServeCheckpoint(checkpoint, host, journal) {
        return (
            checkpoint && (checkpoint.tick === host.nextTick || journal.readFrom(checkpoint.tick))
        );
    }
    static parse(data) {
        if (data.length > RAID_CHANNELS.snapshotBytes * 2) throw Error('Frame too large');
        return JSON.parse(data);
    }
    send(data) {
        const socket = this.socket;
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
    stream(bytes) {
        if (this.send(bytes)) return true;
        this.socket?.close(1011, 'Input stream unavailable');
        return false;
    }
    // Cosmetic control frames are never journalled, replayed, or sent back to the author.
    emote(bytes, { peers, nextTick, limitTicks, drainDeadline, now }) {
        if (
            !this.streaming ||
            this.activation > nextTick ||
            drainDeadline !== null ||
            nextTick >= limitTicks ||
            !Array.isArray(bytes) ||
            bytes.length !== 12 ||
            !bytes.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)
        )
            return;
        const packet = Uint8Array.from(bytes);
        if (!isEmotePacket(packet) || !DEFAULT_EMOTES.some((item) => item.id === packet[3])) return;
        const view = new DataView(packet.buffer);
        const sequence = view.getUint32(8);
        if (view.getUint32(4) !== 0 || sequence <= this.emoteReceived) return;
        // Consume even rate-limited packets. A retry cannot play the same gesture later.
        this.emoteReceived = sequence;
        const at = now();
        if (at < this.nextEmoteAt) return;
        this.nextEmoteAt = at + 500;
        view.setUint32(8, ++this.emoteSent);
        const reaction = JSON.stringify({ type: 'emote', senderId: this.id, packet: [...packet] });
        for (const other of peers.values()) {
            if (
                other === this ||
                !other.streaming ||
                other.activation > nextTick ||
                other.socket?.bufferedAmount > 0
            )
                continue;
            other.send(reaction);
        }
    }
    inputFrame(data) {
        if (typeof data === 'string') return false;
        if (this.input && this.streaming)
            this.input(data instanceof Uint8Array ? data : new Uint8Array(data));
        return true;
    }
    listen(socket, connection, { receive, onDisconnect, onDiagnostic, nextTick }) {
        socket.addEventListener('message', (event) => {
            if (this.connection !== connection || this.socket !== socket) return;
            try {
                receive(event.data);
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
                tick: nextTick(),
                admitted: this.admitted,
            });
            if (this.connection === connection && this.socket === socket) onDisconnect();
        });
        socket.addEventListener('error', () => socket.close(1011, 'Connection error'));
    }
    hello(message, { validVersion, reject, closed, live, begin, snapshot }) {
        if (!validVersion(message)) {
            this.socket.close(CHANNEL_JOIN_CLOSE_CODES.versionMismatch, 'Version mismatch');
            return;
        }
        if (closed || (this.admitted && !live)) return reject();
        if (!this.admitted) {
            if (!message.meta || JSON.stringify(message.meta).length > 8192)
                throw Error('Invalid participant metadata');
            this.meta = message.meta;
        }
        if (!live) begin();
        else snapshot();
    }
    welcome(admission) {
        this.send({
            type: 'welcome',
            ...RAID_COMPATIBILITY,
            playerId: this.id,
            ticket: admission.ticket,
            channel: admission.channel,
        });
    }
    rejectPending() {
        this.waiting = null;
        this.socket?.close(
            this.admitted
                ? CHANNEL_JOIN_CLOSE_CODES.invalidSession
                : CHANNEL_JOIN_CLOSE_CODES.retryLater,
            'Round ended',
        );
    }
}

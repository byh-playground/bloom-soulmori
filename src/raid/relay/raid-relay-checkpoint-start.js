import { encodeRegionCommands } from '../../vendor/gamekit/multiplayer.js';
import { CHANNEL_JOIN_CLOSE_CODES } from '../../vendor/gamekit/transport.js';
import { RAID_CHANNELS, RAID_JOIN_LEAD_TICKS } from '../network-settings.js';
import { sendRaidMessage, sendRaidStream } from './relay-wire.js';

export function startRaidCheckpoint(peer, message, room) {
    if (!room.host || !peer.socket) return;
    if (room.joinClosed()) return room.rejectPending(peer);
    if (
        !Number.isSafeInteger(message.tick) ||
        message.tick < 0 ||
        message.tick > room.host.nextTick ||
        typeof message.snapshot !== 'string' ||
        message.snapshot.length > RAID_CHANNELS.snapshotBytes
    ) {
        peer.socket.close(1011, 'Invalid checkpoint');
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
        peer.socket.close(CHANNEL_JOIN_CLOSE_CODES.retryLater, 'Checkpoint too old');
        return;
    }
    const reconnect = peer.admitted;
    const activation = room.host.nextTick + RAID_JOIN_LEAD_TICKS;
    if (!reconnect) {
        if (room.admissions.length + room.host.group.players.length >= room.maxPlayers) {
            peer.socket.close(CHANNEL_JOIN_CLOSE_CODES.retryLater, 'Room admission limit');
            return;
        }
        room.host.authorizePlayerAt(peer.id, activation);
        room.admissions.push({ playerId: peer.id, tick: activation });
    }
    peer.activation = activation;
    peer.admitted = true;
    room.membership(reconnect ? 'online' : 'join', peer, activation);
    peer.waiting = null;
    if (
        !sendRaidMessage(peer, {
            type: 'start',
            group: room.host.group,
            seed: room.seed,
            tick: message.tick,
            admissions: room.admissions,
            events: room.events.filter((item) => item.tick >= message.tick),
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
        room.sentOpenCommands.length &&
        !sendRaidStream(peer, encodeRegionCommands(room.host.group.epoch, room.sentOpenCommands))
    )
        return;
    peer.streaming = true;
    room.commandPort?.startGuest(peer, room.host.group, room.host.nextTick, (packet) =>
        sendRaidMessage(peer, packet),
    );
}

export function expireRaidPeers(room) {
    for (const peer of [...room.peers.values()]) {
        if (
            peer.socket &&
            !peer.streaming &&
            (peer.waiting?.deadline ?? peer.expires) <= room.now()
        ) {
            peer.socket.close(CHANNEL_JOIN_CLOSE_CODES.retryLater, 'Join timeout');
        }
        if (!peer.socket && peer.expires <= room.now()) {
            if (room.host && peer.admitted)
                room.membership('leave', peer, Math.max(room.host.nextTick, peer.activation));
            room.peers.delete(peer.ticket);
        }
    }
}

export function afterRaidPeerRemoval(peer, room) {
    if (!room.host) return;
    if (![...room.peers.values()].some((p) => p.socket && p.streaming)) {
        if (room.recoverable) return; // The staged world and canonical journal live in this relay's RAM.
        // No live replica can donate a checkpoint. This is a nonpersistent room.
        for (const p of room.peers.values()) {
            room.rejectPending(p);
            p.socket = null;
        }
        room.reset();
        return;
    }
    if (room.joinClosed()) return;
    for (const p of room.peers.values()) {
        if (p.waiting?.donor === peer.id) room.requestSnapshot(p);
    }
}

export function requestRaidSnapshot(peer, peers, now, uuid, reject) {
    const donor = [...peers.values()].find(
        (p) => p !== peer && p.streaming && p.socket?.readyState === 1 && p.admitted,
    );
    if (!donor) {
        reject(peer);
        return;
    }
    peer.waiting = {
        id: uuid(),
        donor: donor.id,
        deadline: now() + RAID_CHANNELS.joinTimeoutMs,
    };
    sendRaidMessage(donor, { type: 'checkpoint-request', id: peer.waiting.id });
}

export function canServeRaidCheckpoint(checkpoint, host, journal) {
    return checkpoint && (checkpoint.tick === host.nextTick || journal.readFrom(checkpoint.tick));
}

export function detachRaidSeat(peer, hold, { commandPort, seats, host, now, membership, peers }) {
    peer.detach?.();
    peer.detach = null;
    peer.streaming = false;
    peer.waiting = null;
    commandPort?.detach?.(peer.socket);
    peer.socket = null;
    seats.disconnect(peer.ticket, peer.connection, { hold });
    if (host && peer.admitted)
        membership(hold ? 'offline' : 'leave', peer, Math.max(host.nextTick, peer.activation));
    peer.expires = hold ? now() + RAID_CHANNELS.reconnectMs : 0;
    if (!hold) peers.delete(peer.ticket);
}

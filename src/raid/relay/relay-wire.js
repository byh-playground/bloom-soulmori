import { DEFAULT_EMOTES, isEmotePacket } from '../../vendor/gamekit/emotes.js';
import { CHANNEL_JOIN_CLOSE_CODES } from '../../vendor/gamekit/transport.js';
import { RAID_CHANNELS, RAID_COMPATIBILITY } from '../network-settings.js';

export function sendRaidMessage(peer, data) {
    const socket = peer.socket;
    if (!socket || socket.readyState !== 1) return false;
    try {
        if (socket.bufferedAmount > RAID_CHANNELS.snapshotBytes * 2) {
            socket.close(CHANNEL_JOIN_CLOSE_CODES.retryLater, 'Backpressure');
            return false;
        }
        socket.send(
            typeof data === 'string' || data instanceof Uint8Array ? data : JSON.stringify(data),
        );
        return true;
    } catch {
        return false;
    }
}
export function sendRaidStream(peer, bytes) {
    if (sendRaidMessage(peer, bytes)) return true;
    peer.socket?.close(1011, 'Input stream unavailable');
    return false;
}
// Cosmetic control frames are never journalled, replayed, or sent back to the author.
export function relayRaidEmote(peer, bytes, { peers, nextTick, limitTicks, drainDeadline, now }) {
    if (
        !peer.streaming ||
        peer.activation > nextTick ||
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
            other.activation > nextTick ||
            other.socket?.bufferedAmount > 0
        )
            continue;
        sendRaidMessage(other, reaction);
    }
}

export function deliverRaidInput(peer, data) {
    if (typeof data === 'string') return false;
    if (peer.input && peer.streaming)
        peer.input(data instanceof Uint8Array ? data : new Uint8Array(data));
    return true;
}

export function parseRaidControl(data) {
    if (data.length > RAID_CHANNELS.snapshotBytes * 2) throw Error('Frame too large');
    return JSON.parse(data);
}

export function bindRaidSocket(
    socket,
    peer,
    connection,
    { receive, onDisconnect, onDiagnostic, nextTick },
) {
    socket.addEventListener('message', (event) => {
        if (peer.connection !== connection || peer.socket !== socket) return;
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
            admitted: peer.admitted,
        });
        if (peer.connection === connection && peer.socket === socket) onDisconnect();
    });
    socket.addEventListener('error', () => socket.close(1011, 'Connection error'));
}

export function broadcastRaidCommands(peers, host, port, kind, original, canonical) {
    const send = port?.[kind]?.({
        group: host.group,
        tick: host.nextTick,
        playerIndex: (playerId) => host.playerIndex(playerId),
        canonical,
    });
    for (const peer of peers.values()) {
        if (peer.streaming && !send?.(peer, (data) => sendRaidStream(peer, data)))
            sendRaidStream(peer, original);
    }
}

export function handleRaidHello(
    peer,
    message,
    { validVersion, reject, closed, live, begin, snapshot },
) {
    if (!validVersion(message)) {
        peer.socket.close(CHANNEL_JOIN_CLOSE_CODES.versionMismatch, 'Version mismatch');
        return;
    }
    if (closed || (peer.admitted && !live)) return reject();
    if (!peer.admitted) {
        if (!message.meta || JSON.stringify(message.meta).length > 8192)
            throw Error('Invalid participant metadata');
        peer.meta = message.meta;
    }
    if (!live) begin();
    else snapshot();
}

export function sendRaidWelcome(peer, admission) {
    sendRaidMessage(peer, {
        type: 'welcome',
        ...RAID_COMPATIBILITY,
        playerId: peer.id,
        ticket: admission.ticket,
        channel: admission.channel,
    });
}

export function rejectPendingRaidPeer(peer) {
    peer.waiting = null;
    peer.socket?.close(
        peer.admitted
            ? CHANNEL_JOIN_CLOSE_CODES.invalidSession
            : CHANNEL_JOIN_CLOSE_CODES.retryLater,
        'Round ended',
    );
}

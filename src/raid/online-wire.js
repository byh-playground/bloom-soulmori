import { REGION_COMMAND_FRAME, REGION_WIDE_COMMAND_FRAME } from '../vendor/gamekit/multiplayer.js';
import { createWorkerWebSocket } from '../vendor/gamekit/transport.js';
import { DEFAULT_EMOTES, isEmotePacket } from '../vendor/gamekit/emotes.js';
import { RaidTransportRoute } from './relay/raid-transport-route.js';

function isDefaultEmote(packet) {
    if (!isEmotePacket(packet) || !DEFAULT_EMOTES.some((item) => item.id === packet[3]))
        return false;
    const view = new DataView(packet.buffer, packet.byteOffset, packet.byteLength);
    return view.getUint32(4) === 0 && view.getUint32(8) !== 0;
}

export function openRaidSocket(
    healthUrl,
    tier,
    credentials,
    previousChannel,
    nativeSocket = false,
) {
    const url = new URL(healthUrl);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    url.pathname = url.pathname.replace(/\/health\/?$/, '/multiplayer');
    url.search = new URLSearchParams({ tier: String(tier), browserStar: 'wss' }).toString();
    if (credentials) {
        url.searchParams.set('channel', credentials.channel);
        url.searchParams.set('ticket', credentials.ticket);
    } else if (previousChannel) {
        url.searchParams.set('previous', previousChannel);
    }
    // The simulation worker receives and applies native WebSocket events in its own realm.
    if (nativeSocket || !globalThis.document) return new WebSocket(url);
    return (
        createWorkerWebSocket(url, {
            mirrorKinds: [REGION_COMMAND_FRAME, REGION_WIDE_COMMAND_FRAME],
        }) ?? new WebSocket(url)
    );
}

export function decodeRaidEmote(packet) {
    if (
        !Array.isArray(packet) ||
        packet.length !== 12 ||
        !packet.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)
    )
        return null;
    const bytes = Uint8Array.from(packet);
    return isDefaultEmote(bytes) ? bytes : null;
}

export function confirmedRaidReply(id, { tick, bytes }) {
    const snapshot = new TextDecoder().decode(bytes);
    const { raid } = JSON.parse(snapshot);
    return raid && raid.status !== 'playing'
        ? { type: 'finished' }
        : { type: 'checkpoint', id, tick, snapshot };
}

export function trySendRaidEmote(socket, packet) {
    if (socket?.bufferedAmount > 0 || !isDefaultEmote(packet)) return false;
    try {
        if (socket?.readyState !== 1) return false;
        socket.send(JSON.stringify({ type: 'emote', packet: [...packet] }));
        return true;
    } catch {
        return false;
    }
}

export function cutoverCheckpointReply(id, world, exactTick) {
    const checkpoint =
        exactTick === undefined ? world.saveConfirmed() : world.saveExactConfirmed?.(exactTick);
    return checkpoint ? confirmedRaidReply(id, checkpoint) : null;
}

// A previously issued browser-room ticket never rotates into a different raid.
export function expiredChannel({ channel }) {
    return RaidTransportRoute.isBrowserRaidChannel(channel) ? undefined : channel;
}

export function deliverOnlineRaidEmote({ senderId, packet }, localId, onEmote) {
    if (!onEmote || typeof senderId !== 'string' || senderId === localId) return;
    const bytes = decodeRaidEmote(packet);
    if (!bytes) return;
    try {
        onEmote(senderId, bytes);
    } catch {
        // A failed HUD effect must not interrupt combat transport.
    }
}

export function deliverRaidBinary(data, inbox, listeners) {
    const bytes = new Uint8Array(data);
    if (!inbox?.receive(bytes)) for (const listener of listeners) listener(bytes);
}

export function observeRaidPong(message, timing, now = performance.now()) {
    timing?.observe(message, now);
    return now - message.at;
}

export function createRaidStatusView({ badgeMetrics, ...state }) {
    const view = { badgeMetrics };
    for (const [key, get] of Object.entries(state))
        Object.defineProperty(view, key, { get, enumerable: true });
    return view;
}

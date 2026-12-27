import { REGION_COMMAND_FRAME, REGION_WIDE_COMMAND_FRAME } from '../vendor/gamekit/multiplayer.js';
import { createWorkerWebSocket } from '../vendor/gamekit/transport.js';
import { DEFAULT_EMOTES, isEmotePacket } from '../vendor/gamekit/emotes.js';

export class RaidEmoteWire {
    static #valid(packet) {
        if (!isEmotePacket(packet) || !DEFAULT_EMOTES.some((item) => item.id === packet[3]))
            return false;
        const view = new DataView(packet.buffer, packet.byteOffset, packet.byteLength);
        return view.getUint32(4) === 0 && view.getUint32(8) !== 0;
    }
    static decode(packet) {
        if (
            !Array.isArray(packet) ||
            packet.length !== 12 ||
            !packet.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)
        )
            return null;
        const bytes = Uint8Array.from(packet);
        return RaidEmoteWire.#valid(bytes) ? bytes : null;
    }
    static send(socket, packet) {
        if (socket?.bufferedAmount > 0 || !RaidEmoteWire.#valid(packet)) return false;
        try {
            if (socket?.readyState !== 1) return false;
            socket.send(JSON.stringify({ type: 'emote', packet: [...packet] }));
            return true;
        } catch {
            return false;
        }
    }
    static receive({ senderId, packet }, localId, onEmote) {
        if (!onEmote || typeof senderId !== 'string' || senderId === localId) return;
        const bytes = RaidEmoteWire.decode(packet);
        if (!bytes) return;
        try {
            onEmote(senderId, bytes);
        } catch {
            // A failed HUD effect must not interrupt combat transport.
        }
    }
}
export class RaidWireCheckpoint {
    static #format(id, { tick, bytes }) {
        const snapshot = new TextDecoder().decode(bytes);
        const { raid } = JSON.parse(snapshot);
        return raid && raid.status !== 'playing'
            ? { type: 'finished' }
            : { type: 'checkpoint', id, tick, snapshot };
    }
    static reply(id, world, exactTick) {
        const checkpoint =
            exactTick === undefined ? world.saveConfirmed() : world.saveExactConfirmed?.(exactTick);
        return checkpoint ? RaidWireCheckpoint.#format(id, checkpoint) : null;
    }
}
export class RaidWireTransport {
    static open(healthUrl, tier, credentials, previousChannel, nativeSocket = false) {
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
    static deliverBinary(data, inbox, listeners) {
        const bytes = new Uint8Array(data);
        if (!inbox?.receive(bytes)) for (const listener of listeners) listener(bytes);
    }
    static observePong(message, timing, now = performance.now()) {
        timing?.observe(message, now);
        return now - message.at;
    }
}
// Accessors are enumerable because the surrounding UI introspects live metrics.
export class RaidConnectionStatus {
    static project({ replica, rttMs, timing, ...readers }) {
        const confirmedBacklog = () => {
            const current = replica();
            return current ? current.sealedThrough - current.tick : 0;
        };
        const badgeMetrics = () => ({
            epoch: replica()?.group.epoch,
            receivedTick: replica()?.sealedThrough,
            appliedTick: replica()?.tick,
            rttMs: rttMs(),
            authorityClock: timing()?.diagnostics(),
        });
        return new RaidConnectionStatus({
            connected: readers.connected,
            ended: readers.ended,
            transitioning: readers.transitioning,
            authorityClockActive: () => Boolean(timing()),
            recovering: readers.recovering,
            confirmedBacklog,
            lastTickReceivedAt: readers.lastTickReceivedAt,
            epoch: () => replica()?.group.epoch,
            badgeMetrics,
        });
    }

    constructor({ badgeMetrics, ...readers }) {
        this.badgeMetrics = badgeMetrics;
        for (const [key, get] of Object.entries(readers))
            Object.defineProperty(this, key, { get, enumerable: true });
    }
}

import * as wire from './online-wire.js';

function connectionStatus(read) {
    return {
        get connected() {
            return read.connected();
        },
        get ended() {
            return read.closed();
        },
        get transitioning() {
            return !read.ready();
        },
        get recovering() {
            return read.reconnecting();
        },
        get confirmedBacklog() {
            const replica = read.replica();
            return replica ? replica.sealedThrough - replica.tick : 0;
        },
        get lastTickReceivedAt() {
            return read.lastTickReceivedAt();
        },
        get epoch() {
            return read.replica()?.group.epoch;
        },
        badgeMetrics() {
            const replica = read.replica();
            return {
                epoch: replica?.group.epoch,
                receivedTick: replica?.sealedThrough,
                appliedTick: replica?.tick,
                rttMs: read.rttMs(),
            };
        },
    };
}

export function createRaidConnectionView({ controller, read, ...actions }) {
    return {
        controller,
        connection: connectionStatus(read),
        get ready() {
            return read.ready();
        },
        get tick() {
            return read.world()?.tick ?? 0;
        },
        get confirmedTick() {
            return read.world()?.confirmedBoundary ?? 0;
        },
        get playerId() {
            return read.localId();
        },
        get authority() {
            const state = read.recovery()?.assignment;
            return state
                ? {
                      roomId: state.group.id,
                      epoch: state.group.epoch,
                      hostId: state.group.hostId,
                      hostKind: state.group.hostKind,
                      standbyId: state.standbyId,
                  }
                : null;
        },
        receiveWindow(message) {
            return read.recovery()?.receiveWindow(message) ?? false;
        },
        get lastClose() {
            return read.lastClose();
        },
        readCheckpointTick: () => read.world()?.rollbackBaseTick,
        ...actions,
    };
}

export function deliverRaidEmote({ senderId, packet }, { ready, onEmote, localId }) {
    if (!ready || !onEmote || typeof senderId !== 'string' || senderId === localId) return;
    const bytes = wire.decodeRaidEmote(packet);
    if (!bytes) return;
    try {
        (0, onEmote)(senderId, bytes);
    } catch {
        // A failed HUD effect must not interrupt combat transport.
    }
}

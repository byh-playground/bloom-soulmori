import {
    createRegionHostLinks,
    createRegionHostProbe,
    createRegionHostSignalScopes,
} from '../vendor/gamekit/transport.js';
import { bindSimulationPacketTransport } from '../vendor/gamekit/simulation-host.js';

const PACKETS = 'gamekit-simulation-packet-v1';

export function createRaidHostWindow({ post }) {
    const links = new Map();
    const byId = new Map();
    let scopes;
    let pool;
    let roomId;
    let localId;
    let assignment;
    let timer;
    let nextId = 0;
    let closed = false;

    function closeLink(id) {
        const link = links.get(id);
        if (!link) return;
        links.delete(id);
        byId.delete(link.id);
        link.bridge.close();
        post({ type: 'raid-host-link-closed', remoteId: id, id: link.id });
    }

    function release() {
        clearInterval(timer);
        timer = undefined;
        for (const id of links.keys()) closeLink(id);
        pool?.dispose();
        scopes?.close();
        pool = scopes = undefined;
    }

    function refresh() {
        if (!pool || closed) return;
        const ready = new Set(pool.readyIds());
        for (const id of links.keys()) {
            if (!ready.has(id) || links.get(id).peer !== pool.peer(id)) closeLink(id);
        }
        for (const remoteId of ready) {
            let link = links.get(remoteId);
            if (!link) {
                const peer = pool.peer(remoteId);
                const id = 'raid-rtc:' + ++nextId;
                post({ type: 'raid-host-link-open', id, remoteId });
                const bridge = bindSimulationPacketTransport({
                    id,
                    transport: peer.transport,
                    post,
                    onError: () => closeLink(remoteId),
                });
                const probe = createRegionHostProbe({
                    from: localId,
                    to: remoteId,
                    peerConnection: peer.peerConnection,
                    transport: peer.transport,
                    now: () => performance.timeOrigin + performance.now(),
                });
                link = { id, peer, bridge, probe, sampledAt: 0 };
                links.set(remoteId, link);
                byId.set(id, link);
            }
            const now = performance.now();
            if (now - link.sampledAt < 1000) continue;
            link.sampledAt = now;
            void link.probe.sample().then((report) => {
                if (!closed && links.get(remoteId) === link) {
                    post({
                        type: 'raid-host-link-quality',
                        report: { ...report, epoch: assignment.group.epoch },
                    });
                }
            });
        }
    }

    return Object.freeze({
        receive(message) {
            if (closed) return false;
            if (message.type === PACKETS) {
                return byId.get(message.id)?.bridge.receive(message) ?? false;
            }
            if (message.type === 'raid-host-window-signal') {
                return scopes?.receive(message.envelope) ?? false;
            }
            if (message.type === 'raid-host-window-state') {
                const state = message.state;
                if (roomId !== state.group.id || localId !== message.playerId) {
                    release();
                    roomId = state.group.id;
                    localId = message.playerId;
                    scopes = createRegionHostSignalScopes({
                        localPlayerId: localId,
                        readAssignment: () => assignment,
                        send: (envelope) => post({ type: 'raid-host-route', envelope }),
                    });
                    pool = createRegionHostLinks({
                        localPlayerId: localId,
                        roomId,
                        signalerFor: scopes.signalerFor,
                    });
                }
                assignment = state;
                const players = state.members
                    ?.filter((entry) => entry.status === 'online')
                    .map((entry) => entry.playerId);
                // An admitted player can be in the epoch's admission tail without
                // being in the immutable initial index roster used by the sequencer.
                const rtcAssignment = {
                    ...state,
                    group: {
                        ...state.group,
                        players: Array.from(
                            new Set([
                                ...state.group.players,
                                ...(state.admissions ?? []).map(({ playerId }) => playerId),
                            ]),
                        ),
                    },
                };
                pool.reconcile(rtcAssignment, players);
                refresh();
                timer ??= setInterval(refresh, 100);
                return true;
            }
            return false;
        },
        close() {
            closed = true;
            release();
        },
    });
}

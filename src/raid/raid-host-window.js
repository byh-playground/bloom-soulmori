import {
    createRegionHostLinks,
    createRegionHostProbe,
    createRegionHostSignalScopes,
} from '../vendor/gamekit/transport.js';
import { bindSimulationPacketTransport } from '../vendor/gamekit/simulation-host.js';

const PACKETS = 'gamekit-simulation-packet-v1';

class RaidHostWindow {
    #links = new Map();
    #byId = new Map();
    #scopes;
    #pool;
    #roomId;
    #localId;
    #assignment;
    #rtcAssignment;
    #onlinePlayers;
    #lastLinkRetry = 0;
    #timer;
    #nextId = 0;
    #closed = false;
    #post;

    constructor(post) {
        this.#post = post;
    }

    #closeLink(id) {
        const link = this.#links.get(id);
        if (!link) return;
        this.#links.delete(id);
        this.#byId.delete(link.id);
        link.bridge.close();
        this.#post({ type: 'raid-host-link-closed', remoteId: id, id: link.id });
    }

    #release() {
        clearInterval(this.#timer);
        this.#timer = undefined;
        for (const id of this.#links.keys()) this.#closeLink(id);
        this.#pool?.dispose();
        this.#scopes?.close();
        this.#pool = this.#scopes = undefined;
    }

    #refresh() {
        if (!this.#pool || this.#closed) return;
        const stamp = performance.now();
        if (stamp - this.#lastLinkRetry >= 1000) {
            this.#lastLinkRetry = stamp;
            this.#pool.reconcile(this.#rtcAssignment, this.#onlinePlayers);
        }
        const ready = new Set(this.#pool.readyIds());
        for (const id of this.#links.keys()) {
            if (!ready.has(id) || this.#links.get(id).peer !== this.#pool.peer(id))
                this.#closeLink(id);
        }
        for (const remoteId of ready) {
            let link = this.#links.get(remoteId);
            if (!link) {
                const peer = this.#pool.peer(remoteId);
                const id = 'raid-rtc:' + ++this.#nextId;
                this.#post({ type: 'raid-host-link-open', id, remoteId });
                const bridge = bindSimulationPacketTransport({
                    id,
                    transport: peer.transport,
                    post: this.#post,
                    onError: () => this.#closeLink(remoteId),
                });
                const probe = createRegionHostProbe({
                    from: this.#localId,
                    to: remoteId,
                    peerConnection: peer.peerConnection,
                    transport: peer.transport,
                    now: () => performance.timeOrigin + performance.now(),
                });
                link = { id, peer, bridge, probe, sampledAt: 0 };
                this.#links.set(remoteId, link);
                this.#byId.set(id, link);
            }
            const now = performance.now();
            if (now - link.sampledAt < 1000) continue;
            link.sampledAt = now;
            void link.probe.sample().then((report) => {
                if (!this.#closed && this.#links.get(remoteId) === link) {
                    this.#post({
                        type: 'raid-host-link-quality',
                        report: { ...report, epoch: this.#assignment.group.epoch },
                    });
                }
            });
        }
    }

    #reconcile(state, playerId) {
        if (this.#roomId !== state.group.id || this.#localId !== playerId) {
            this.#release();
            this.#roomId = state.group.id;
            this.#localId = playerId;
            this.#scopes = createRegionHostSignalScopes({
                localPlayerId: this.#localId,
                readAssignment: () => this.#assignment,
                send: (envelope) => this.#post({ type: 'raid-host-route', envelope }),
            });
            this.#pool = createRegionHostLinks({
                localPlayerId: this.#localId,
                roomId: this.#roomId,
                signalerFor: this.#scopes.signalerFor,
            });
        }
        this.#assignment = state;
        this.#onlinePlayers = state.members
            ? state.members
                  .filter((entry) => entry.status === 'online')
                  .map((entry) => entry.playerId)
            : state.group.players;
        // RTC capacity is the live roster, not the growing command index roster.
        // Include our own id for teardown even while it is not yet active.
        this.#rtcAssignment = {
            ...state,
            group: {
                ...state.group,
                players: Array.from(new Set([...this.#onlinePlayers, this.#localId])),
            },
        };
        this.#lastLinkRetry = performance.now();
        this.#pool.reconcile(this.#rtcAssignment, this.#onlinePlayers);
        this.#refresh();
        this.#timer ??= setInterval(() => this.#refresh(), 100);
    }

    readyPeers() {
        return this.#pool?.readyIds() ?? [];
    }

    receive(message) {
        if (this.#closed) return false;
        if (message.type === PACKETS) {
            return this.#byId.get(message.id)?.bridge.receive(message) ?? false;
        }
        if (message.type === 'raid-host-window-signal') {
            return this.#scopes?.receive(message.envelope) ?? false;
        }
        if (message.type !== 'raid-host-window-state') return false;
        this.#reconcile(message.state, message.playerId);
        return true;
    }

    close() {
        this.#closed = true;
        this.#release();
    }
}

export function createRaidHostWindow({ post }) {
    return new RaidHostWindow(post);
}

import { encodeRegionCommands } from '../../vendor/gamekit/multiplayer.js';
import { encodeMeshCommandManifest } from './mesh-command-wire.js';
import { RAID_NETWORK_SETTINGS } from '../network-settings.js';

const MAX_REPAIR_HISTORY = 24;
const MAX_OUTGOING = 24;
export const MESH_CANONICAL_TAG = 251;

function tagged(bytes) {
    const frame = new Uint8Array(bytes.length + 1);
    frame[0] = MESH_CANONICAL_TAG;
    frame.set(bytes, 1);
    return frame;
}

// This transport adapter observes already selected commands from RaidRelayRoom.
// Neither an RTC peer's readiness nor an async digest can hold the authority clock.
class MeshHostCommandPort {
    #sessions = new Map();
    #journal = new Map();
    #serial = Promise.resolve();
    #generation = 0;
    #onSeat;

    constructor({ onSeat = () => {} } = {}) {
        this.#onSeat = onSeat;
    }

    activate(socket, boundary, epoch) {
        if (
            !socket ||
            !Number.isSafeInteger(boundary) ||
            boundary < 0 ||
            !Number.isSafeInteger(epoch) ||
            epoch < 0 ||
            this.#sessions.has(socket)
        )
            return false;
        this.#sessions.set(socket, { boundary, epoch, lastRepair: boundary - 1, queued: 0 });
        return true;
    }
    seatActivated(peer, info) {
        this.#onSeat(peer.socket, {
            ...info,
            playerId: peer.id,
            activeAt: peer.activation,
            connection: peer.sequenceBase / 1000000000,
        });
    }
    open({ group, canonical }) {
        return ({ socket }, send) => {
            const stream = this.#sessions.get(socket);
            if (stream?.epoch !== group.epoch) return false;
            const normal = canonical.filter((row) => row.tick < stream.boundary);
            if (normal.length) send(encodeRegionCommands(group.epoch, normal));
            return true;
        };
    }
    seal({ group, canonical: packet, playerIndex }) {
        if (this.#sessions.size === 0) return () => false;
        const { epoch } = group;
        const tick = packet.fromTick;
        const rows = packet.commands.map(({ playerId, sequence, payload }) => ({
            playerIndex: playerIndex(playerId),
            sequence,
            payload: payload.slice(),
        }));
        this.#journal.set(tick, { epoch, rows });
        while (this.#journal.size > MAX_REPAIR_HISTORY)
            this.#journal.delete(this.#journal.keys().next().value);
        const g = this.#generation;
        // Freeze the recipient list synchronously with the original seal. Serial hashing
        // orders outgoing manifests, but does not await any recipient or repair.
        const outgoing = [];
        this.#serial = this.#serial
            .then(async () => {
                if (g !== this.#generation || !outgoing.length) return;
                const bytes = tagged(await encodeMeshCommandManifest({ epoch, tick, rows }));
                if (g !== this.#generation) return;
                for (const { socket, stream, send } of outgoing) {
                    if (this.#sessions.get(socket) !== stream) continue;
                    stream.queued--;
                    if (!send(bytes)) socket.close(1012, 'Mesh manifest unavailable');
                }
            })
            .catch(() => {
                for (const { socket, stream } of outgoing)
                    if (this.#sessions.get(socket) === stream)
                        socket.close(1012, 'Mesh manifest invalid');
            });
        return ({ socket }, send) => {
            const stream = this.#sessions.get(socket);
            if (stream?.epoch !== epoch || tick < stream.boundary) return false;
            if (stream.queued >= MAX_OUTGOING) socket.close(1012, 'Mesh transport backlog');
            else {
                stream.queued++;
                outgoing.push({ socket, stream, send });
            }
            return true;
        };
    }
    receive(peer, request, send, context) {
        if (request?.type === 'raid-mesh-stream-ready') {
            const { boundary, group } = context ?? {};
            if (
                !peer.socket ||
                !peer.streaming ||
                !peer.admitted ||
                group?.epoch !== request.epoch ||
                !Number.isSafeInteger(boundary) ||
                this.#sessions.has(peer.socket)
            )
                return true;
            // Any open unconfirmed rows already sent on the old path finish before this edge's
            // first compact seal. Future rows are filtered per recipient at this agreed boundary.
            const start = boundary + RAID_NETWORK_SETTINGS.inputLimits.reservationWindowTicks;
            this.#sessions.set(peer.socket, {
                boundary: start,
                epoch: group.epoch,
                lastRepair: start - 1,
                queued: 0,
            });
            if (!send({ type: 'raid-mesh-stream', epoch: group.epoch, boundary: start }))
                peer.socket.close(1012, 'Mesh transition unavailable');
            return true;
        }
        if (request?.type !== 'raid-mesh-repair') return false;
        const stream = this.#sessions.get(peer.socket);
        const stored = this.#journal.get(request.tick);
        if (
            !stream ||
            !Number.isSafeInteger(request.tick) ||
            request.epoch !== stream.epoch ||
            stored?.epoch !== stream.epoch ||
            request.tick <= stream.lastRepair ||
            request.tick < stream.boundary
        )
            return true;
        stream.lastRepair = request.tick;
        send({
            type: 'raid-mesh-exact',
            epoch: stream.epoch,
            tick: request.tick,
            payloads: stored.rows.map(({ payload }) => [...payload]),
        });
        return true;
    }
    detach(socket) {
        this.#sessions.delete(socket);
    }
    reset() {
        this.#generation++;
        this.#sessions.clear();
        this.#journal.clear();
        this.#serial = Promise.resolve();
    }
}
export function createMeshHostCommandPort(options) {
    return new MeshHostCommandPort(options);
}

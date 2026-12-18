import { encodeRegionCommands, encodeRegionCommandSeal } from '../../vendor/gamekit/multiplayer.js';
import { encodeMeshCommandManifest } from './mesh-command-wire.js';
import { sendRaidMessage } from './relay-wire.js';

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
    #local;

    constructor({ onSeat = () => {} } = {}) {
        this.#onSeat = onSeat;
    }

    startLocal(peer) {
        this.#local = peer;
    }

    startGuest(peer, group, boundary, send) {
        const socket = peer.socket;
        if (!socket || !Number.isSafeInteger(boundary) || this.#sessions.has(socket)) return;
        this.#sessions.set(socket, {
            boundary,
            epoch: group.epoch,
            lastRepair: boundary - 1,
            queued: 0,
        });
        // Initial checkpoint/tail precedes this marker on the same reliable channel.
        if (!send({ type: 'raid-mesh-stream', groupId: group.id, epoch: group.epoch, boundary }))
            socket.close(1012, 'Mesh stream unavailable');
    }

    acceptProvisional(command, epoch) {
        this.localAccepted(command, epoch);
        return true;
    }

    checkpointProvisional() {
        return []; // Cold entry uses canonical history only; exact repair handles missing bytes.
    }

    localAccepted(command, epoch) {
        if (!this.#local?.socket) return;
        sendRaidMessage(this.#local, {
            type: 'raid-mesh-local-provisional',
            epoch,
            ...command,
            payload: [...command.payload],
        });
    }

    pong(at, host) {
        return {
            type: 'pong',
            at,
            ...(host
                ? {
                      authority: {
                          epoch: host.group.epoch,
                          tick: host.nextTick,
                      },
                  }
                : {}),
        };
    }

    seatActivated(peer, info) {
        this.#onSeat(peer.socket, {
            ...info,
            playerId: peer.id,
            activeAt: peer.activation,
            connection: peer.sequenceBase / 1000000000,
        });
    }
    seal({ group, canonical: packet, playerIndex }) {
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
        return (peer, send) => {
            if (peer === this.#local) {
                // Same-tab Worker canonical handoff only, not a player-to-player relay.
                const exact = rows.map((row, order) => ({ tick, ...row, order }));
                if (!exact.length || send(encodeRegionCommands(epoch, exact)))
                    send(encodeRegionCommandSeal(epoch, tick, tick + 1, exact.length));
                return true;
            }
            const { socket } = peer;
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
    receive(peer, request, send) {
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
        if (this.#local?.socket === socket) this.#local = null;
    }
    reset() {
        this.#generation++;
        this.#local = null;
        this.#sessions.clear();
        this.#journal.clear();
        this.#serial = Promise.resolve();
    }
}
export function createMeshHostCommandPort(options) {
    return new MeshHostCommandPort(options);
}

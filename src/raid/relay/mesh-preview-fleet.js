import { validRaidCommand } from '../simulation/participant.js';
import { openRaidRtcPeer } from './raid-rtc-peer.js';

const MESH_DIRECT_TAG = 250;
const SIZE = 16;

export function encodeMeshDirect({ tick, sequence, payload }) {
    if (
        !Number.isSafeInteger(tick) ||
        tick < 0 ||
        tick > 0xffff_ffff ||
        !Number.isSafeInteger(sequence) ||
        sequence < 0 ||
        !validRaidCommand(payload)
    )
        return null;
    const output = new Uint8Array(SIZE);
    const view = new DataView(output.buffer);
    view.setUint8(0, MESH_DIRECT_TAG);
    view.setUint32(1, tick);
    view.setFloat64(5, sequence);
    output.set(payload, 13);
    return output;
}

export function readMeshDirect(frame) {
    if (frame.length !== SIZE || frame[0] !== MESH_DIRECT_TAG) return null;
    const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
    const sequence = view.getFloat64(5);
    const payload = frame.slice(13);
    if (!Number.isSafeInteger(sequence) || sequence < 0 || !validRaidCommand(payload)) return null;
    return { sequence, tick: view.getUint32(1), payload };
}

export class MeshPreviewFleet {
    #send;
    #hostSend;
    #receiveDirect;
    #local;
    #edges = new Map();
    #signaling = new Set();
    #room;
    #localhost;

    constructor({ send, hostSend, receiveDirect, localhost }) {
        this.#send = send;
        this.#hostSend = hostSend;
        this.#receiveDirect = receiveDirect;
        this.#localhost = localhost;
    }

    #connect(local, other) {
        const controller = new AbortController();
        const vertex = { binding: other, controller };
        this.#edges.set(other.controlSeat, vertex);
        void openRaidRtcPeer({
            id: local.controlSeat,
            remoteId: other.controlSeat,
            epoch: local.epoch,
            initiator: local.playerIndex < other.playerIndex,
            rtcConfig: this.#localhost ? { iceServers: [] } : undefined,
            signal: controller.signal,
            send: (packet) =>
                this.#send({
                    ...packet,
                    type: 'raid-mesh-signal',
                    roomId: this.#room.roomId,
                    fromConnection: local.connection,
                    toConnection: other.connection,
                }),
            subscribe: (callback) => {
                const listener = (packet) => {
                    if (
                        packet.roomId === local.roomId &&
                        packet.fromConnection === other.connection &&
                        packet.toConnection === local.connection
                    )
                        callback({ ...packet, type: 'raid-star-signal' });
                };
                this.#signaling.add(listener);
                return () => this.#signaling.delete(listener);
            },
        })
            .then(({ socket, close }) => {
                if (controller.signal.aborted || this.#edges.get(other.controlSeat) !== vertex)
                    return close();
                vertex.socket = socket;
                vertex.close = close;
                socket.addEventListener('message', ({ data }) => {
                    if (this.#edges.get(other.controlSeat) !== vertex || typeof data === 'string')
                        return;
                    const payload = readMeshDirect(new Uint8Array(data));
                    if (payload) this.#receiveDirect(vertex.binding, payload);
                });
            })
            .catch(() => {
                // Missing direct edges never stall the authority. The guest repairs from its RTC host.
            });
    }

    roster({ roomId, epoch, seats, you, host }) {
        if (!roomId || !Array.isArray(seats) || !Number.isSafeInteger(epoch)) return null;
        const own = seats.find((seat) => seat.controlSeat === you);
        const toBinding = (slot) => ({ ...slot, epoch, roomId, playerIndex: slot.index });
        const next = own ? toBinding(own) : null;
        if (
            this.#local &&
            (this.#local.roomId !== roomId ||
                this.#local.epoch !== epoch ||
                !next ||
                next.connection !== this.#local.connection)
        )
            this.close();
        this.#local = next;
        this.#room = { roomId, epoch, host };
        const active = new Map(seats.map((seat) => [seat.controlSeat, toBinding(seat)]));
        for (const [id, entry] of this.#edges) {
            if (entry.binding.connection === active.get(id)?.connection) continue;
            entry.controller.abort();
            entry.close?.();
            this.#edges.delete(id);
        }
        if (next && you !== host) {
            for (const [id, slot] of active)
                if (id !== you && id !== host && !this.#edges.has(id)) this.#connect(next, slot);
        }
        return { local: next, owner: active.get(host) };
    }

    signal(packet) {
        for (const listener of this.#signaling) listener(packet);
    }

    publish(input) {
        if (!this.#local) return false;
        const frame = encodeMeshDirect(input);
        if (!frame) return false;
        this.#receiveDirect(this.#local, input); // Own exact cache for manifest reconstruction.
        if (this.#local.controlSeat === this.#room.host) this.#hostSend(frame);
        else {
            for (const { socket } of this.#edges.values())
                if (socket?.readyState === 1) {
                    try {
                        socket.send(frame);
                    } catch {
                        /* Recipients can independently repair. */
                    }
                }
        }
        return true;
    }

    close() {
        this.#local = null;
        this.#room = null;
        for (const { controller, close } of this.#edges.values()) {
            controller.abort();
            close?.();
        }
        this.#edges.clear();
        this.#signaling.clear();
    }
}

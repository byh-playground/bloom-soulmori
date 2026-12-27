import { MESH_CANONICAL_TAG, MeshCommandReceiver } from '../../vendor/gamekit/multiplayer.js';
import { readMeshDirect } from '../../vendor/gamekit/transport.js';
import { RAID_COMMAND_BYTES } from '../network-settings.js';
import { RaidCommandBatch } from '../simulation/participant.js';

const DIRECT_CODEC = { payloadBytes: RAID_COMMAND_BYTES, validPayload: RaidCommandBatch.valid };

const REQUEST_DEADLINE_MS = 800;

/** Decorator: consumers keep the ordinary GameKit/Worker carrier interface. */
export class MeshPreviewSocket extends EventTarget {
    static #isExactPayload(row) {
        return (
            Array.isArray(row) &&
            row.length === RAID_COMMAND_BYTES &&
            row.every((value) => Number.isInteger(value) && value >= 0 && value <= 255)
        );
    }

    #socket;
    #published;
    #owner;
    #receiver;
    #repair;
    #group;
    #frozen = false;
    binaryType = 'arraybuffer';
    meshClock = false;

    constructor(socket, publish, { authorityClock = false } = {}) {
        super();
        this.#socket = socket;
        this.#published = publish;
        this.meshClock = authorityClock;
        socket.addEventListener('message', ({ data }) => this.#receive(data));
        socket.addEventListener('close', ({ code, reason }) => {
            this.#freeze();
            const event = new Event('close');
            Object.assign(event, { code, reason });
            this.dispatchEvent(event);
        });
    }

    get readyState() {
        return this.#socket.readyState;
    }

    get bufferedAmount() {
        return this.#socket.bufferedAmount;
    }

    send(data) {
        return this.#socket.send(data);
    }

    publishProvisional(command) {
        if (!this.#frozen) this.#published(command);
    }

    bindRoster({ local, owner }) {
        if (this.#frozen || !local || !owner) return;
        this.#owner = owner;
    }

    trustDirect(binding, input) {
        if (!this.#frozen) this.#receiver?.direct(binding, input);
    }

    #sendControl(packet) {
        try {
            this.#socket.send(JSON.stringify(packet));
        } catch {
            this.close(1012, 'Mesh control unavailable');
        }
    }

    #requestExact = (tick) => {
        if (this.#repair) throw new Error('Overlapping exact mesh repair');
        return new Promise((resolve, reject) => {
            const timer = setTimeout(
                () => this.close(1012, 'Exact mesh repair timed out'),
                REQUEST_DEADLINE_MS,
            );
            this.#repair = { tick, resolve, reject, timer };
            this.#sendControl({ type: 'raid-mesh-repair', tick, epoch: this.#group.epoch });
        });
    };

    #meshControl(packet) {
        if (packet.type === 'raid-mesh-stream') {
            if (
                this.#receiver ||
                packet.epoch !== this.#group?.epoch ||
                packet.groupId !== this.#group.id
            )
                return;
            this.#receiver = new MeshCommandReceiver({
                payloadBytes: RAID_COMMAND_BYTES,
                validCommand: RaidCommandBatch.valid,
                epoch: packet.epoch,
                startTick: packet.boundary,
                readBinding: (binding) => binding, // All senders are locally scoped by authenticated roster edges.
                deliverProvisional: (data) =>
                    this.dispatchEvent(
                        new MessageEvent('raid-provisional', {
                            data: { ...data, epoch: packet.epoch },
                        }),
                    ),
                deliverCanonical: (bytes) =>
                    this.dispatchEvent(new MessageEvent('message', { data: bytes.buffer })),
                requestExact: this.#requestExact,
            });
        } else if (packet.type === 'raid-mesh-local-provisional') {
            if (
                packet.epoch === this.#group?.epoch &&
                MeshPreviewSocket.#isExactPayload(packet.payload)
            ) {
                this.dispatchEvent(
                    new MessageEvent('raid-provisional', {
                        data: { ...packet, payload: Uint8Array.from(packet.payload) },
                    }),
                );
            }
        } else if (packet.type === 'raid-mesh-exact') {
            const pending = this.#repair;
            if (
                !pending ||
                packet.tick !== pending.tick ||
                packet.epoch !== this.#group?.epoch ||
                !Array.isArray(packet.payloads) ||
                !packet.payloads.every(MeshPreviewSocket.#isExactPayload)
            )
                return;
            clearTimeout(pending.timer);
            this.#repair = null;
            pending.resolve(packet.payloads.map((row) => Uint8Array.from(row)));
        }
    }

    #receive(data) {
        if (this.#frozen) return;
        try {
            if (typeof data === 'string' && data.startsWith('{"type":"raid-mesh-')) {
                this.#meshControl(JSON.parse(data));
                return;
            }
            if (typeof data === 'string' && data.startsWith('{"type":"start",')) {
                const { group } = JSON.parse(data);
                this.#group = { id: group.id, epoch: group.epoch };
            }
            if (typeof data !== 'string' && this.#receiveBinary(new Uint8Array(data))) return;
            this.dispatchEvent(new MessageEvent('message', { data }));
        } catch {
            this.close(1012, 'Invalid mesh control');
        }
    }

    #receiveBinary(frame) {
        if (frame[0] === MESH_CANONICAL_TAG) {
            if (!this.#receiver) this.close(1012, 'Mesh seal before stream start');
            else
                void this.#receiver
                    .seal(frame.subarray(1))
                    .catch(() => this.close(1012, 'Unproven mesh seal'));
            return true;
        }
        const direct = readMeshDirect(frame, DIRECT_CODEC);
        if (direct) {
            if (this.#owner) this.trustDirect(this.#owner, direct);
            return true;
        }
        return false;
    }

    #freeze() {
        this.#frozen = true;
        this.#receiver?.close();
        if (this.#repair) {
            clearTimeout(this.#repair.timer);
            this.#repair.reject(new Error('Mesh route closed'));
            this.#repair = null;
        }
    }

    close(code, reason) {
        this.#freeze();
        return this.#socket.close(code, reason);
    }
}

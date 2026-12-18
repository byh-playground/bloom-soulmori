import { encodeRegionCommands, encodeRegionCommandSeal } from '../../vendor/gamekit/multiplayer.js';
import { validRaidCommand } from '../simulation/participant.js';
import { reconstructMeshCommandManifest } from './mesh-command-wire.js';

const MAX_PENDING = 512;
const MAX_WAITING_SEALS = 24;
const MAX_LOOKAHEAD_TICKS = 36;
const id = (tick, index, sequence) => tick + ':' + index + ':' + sequence;

/** Input adapter for the existing GameKit command inbox. No alternate simulation authority.
 *
 * The selected live RTC connection supplies binding; direct command callers cannot assign a slot.
 * deliverCanonical receives the same ordinary GameKit frames a Star recipient already consumes.
 * requestExact must be scoped to the authenticated host/epoch and bounded by the injected carrier.
 */
export class MeshCommandReceiver {
    #epoch;
    #readBinding;
    #deliverProvisional;
    #deliverCanonical;
    #requestExact;
    #pending = new Map();
    #queue = Promise.resolve();
    #queued = 0;
    #cursor;
    #closed = false;

    constructor({
        epoch,
        startTick,
        readBinding,
        deliverProvisional,
        deliverCanonical,
        requestExact,
    }) {
        if (
            !Number.isSafeInteger(epoch) ||
            epoch < 0 ||
            !Number.isSafeInteger(startTick) ||
            startTick < 0 ||
            typeof readBinding !== 'function' ||
            typeof deliverProvisional !== 'function' ||
            typeof deliverCanonical !== 'function' ||
            typeof requestExact !== 'function'
        )
            throw new TypeError('Invalid mesh receiver adapter');
        this.#epoch = epoch;
        this.#cursor = startTick;
        this.#readBinding = readBinding;
        this.#deliverProvisional = deliverProvisional;
        this.#deliverCanonical = deliverCanonical;
        this.#requestExact = requestExact;
    }

    direct(sender, { tick, sequence, payload } = {}) {
        if (
            this.#closed ||
            !Number.isSafeInteger(tick) ||
            tick < this.#cursor ||
            tick - this.#cursor >= MAX_LOOKAHEAD_TICKS ||
            !Number.isSafeInteger(sequence) ||
            sequence < 0 ||
            !validRaidCommand(payload)
        )
            return false;
        const binding = this.#readBinding(sender);
        if (
            !binding ||
            binding.epoch !== this.#epoch ||
            !Number.isInteger(binding.playerIndex) ||
            binding.playerIndex < 0 ||
            binding.playerIndex > 255 ||
            !Number.isSafeInteger(binding.activeAt) ||
            tick < binding.activeAt
        )
            return false;
        const { playerIndex } = binding;
        const key = id(tick, playerIndex, sequence);
        if (this.#pending.has(key) || this.#pending.size >= MAX_PENDING) return false;
        const row = { tick, playerIndex, sequence, payload: Uint8Array.from(payload) };
        this.#pending.set(key, row);
        this.#deliverProvisional({ ...row, payload: row.payload.slice() });
        return true;
    }

    seal(frame) {
        if (this.#closed) return Promise.resolve(false);
        if (!(frame instanceof Uint8Array) || this.#queued >= MAX_WAITING_SEALS) {
            this.close();
            return Promise.reject(new Error('Mesh seal receiver capacity or frame error'));
        }
        const message = frame.slice();
        this.#queued++;
        this.#queue = this.#queue
            .then(async () => {
                if (this.#closed) return false;
                const { tick, commands } = await reconstructMeshCommandManifest({
                    frame: message,
                    epoch: this.#epoch,
                    getPayload: (at, playerIndex, sequence) =>
                        this.#pending.get(id(at, playerIndex, sequence))?.payload,
                    getExactPayloads: (at) => {
                        if (at !== this.#cursor || this.#closed)
                            throw new Error('Unexpected mesh seal boundary');
                        return this.#requestExact(at);
                    },
                });
                if (this.#closed) return false;
                if (tick !== this.#cursor) throw new Error('Noncontiguous mesh seal');
                if (commands.length)
                    this.#deliverCanonical(encodeRegionCommands(this.#epoch, commands));
                this.#deliverCanonical(
                    encodeRegionCommandSeal(this.#epoch, tick, tick + 1, commands.length),
                );
                this.#cursor++;
                for (const [key, row] of this.#pending)
                    if (row.tick <= tick) this.#pending.delete(key);
                return true;
            })
            .catch((error) => {
                this.close();
                throw error;
            })
            .finally(() => {
                this.#queued--;
            });
        return this.#queue;
    }

    close() {
        this.#closed = true;
        this.#pending.clear();
    }
}

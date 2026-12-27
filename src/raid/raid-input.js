import { deterministicMath as fixedMath } from '../vendor/gamekit/deterministic.js';
import { RAID_EDGE } from './network-settings.js';
import { createMultiplayerInputBridge } from '../vendor/gamekit/multiplayer.js';

const AXIS_CENTER = 128;
const AXIS_SCALE = 127;

export class RaidInputCodec {
    #ports;
    #sample = {};
    constructor(ports) {
        this.#ports = ports;
    }
    static isMoving(input) {
        return input[0] !== AXIS_CENTER || input[1] !== AXIS_CENTER;
    }
    static neutral() {
        return Uint8Array.of(AXIS_CENTER, AXIS_CENTER, 0);
    }
    #held(name) {
        return Number(this.#ports.actions.sampleInto(name, this.#sample).held);
    }
    readHeld() {
        if (!this.#ports.isActive()) {
            this.#ports.onMovement(false);
            return RaidInputCodec.neutral();
        }
        let x = this.#held('right') - this.#held('left') + this.#ports.joystick.x;
        let y = this.#held('down') - this.#held('up') + this.#ports.joystick.y;
        const length = fixedMath.hypot(x, y);
        if (length > 1) {
            x /= length;
            y /= length;
        }
        const packet = Uint8Array.of(
            Math.round(x * AXIS_SCALE) + AXIS_CENTER,
            Math.round(y * AXIS_SCALE) + AXIS_CENTER,
            0,
        );
        this.#ports.onMovement(RaidInputCodec.isMoving(packet));
        return packet;
    }
    encodeEdge(event, packet) {
        if (
            !event ||
            !this.#ports.isActive() ||
            event.action !== 'dash' ||
            event.kind === 'released'
        )
            return null;
        const skill = !RaidInputCodec.isMoving(packet) && this.#ports.resonanceReady();
        return Uint8Array.of(
            AXIS_CENTER,
            AXIS_CENTER,
            skill ? RAID_EDGE.resonance : RAID_EDGE.roll,
        );
    }
    // A press is encoded now, never after a hold timer or on release.
    static bridge({
        actions,
        joystick,
        isActive,
        resonanceReady = () => false,
        onMovement = () => {},
        submit,
        onRejected,
    }) {
        const codec = new RaidInputCodec({
            actions,
            joystick,
            isActive,
            resonanceReady,
            onMovement,
        });
        return createMultiplayerInputBridge({
            actions,
            readHeld: codec.readHeld.bind(codec),
            encodeEdge: (event) =>
                event.action === 'dash' && event.kind !== 'released'
                    ? codec.encodeEdge(event, codec.readHeld())
                    : null,
            submit,
            onRejected,
        });
    }
}
export class WorkerRaidInput {
    #ports;
    #codec;
    #generation = -1;
    #ready = false;
    #disposed = false;
    #unsubscribe;
    constructor({
        actions,
        joystick,
        isActive,
        resetInputs,
        resonanceReady = () => false,
        onMovement = () => {},
        send,
    }) {
        this.#ports = { resetInputs, onMovement, send };
        this.#codec = new RaidInputCodec({
            actions,
            joystick,
            isActive,
            resonanceReady,
            onMovement,
        });
        this.#unsubscribe = actions.subscribe(this.#publish.bind(this));
    }
    flush() {
        return this.#publish(null);
    }
    #publish(event) {
        if (!this.#ready || this.#disposed) return false;
        const held = this.#codec.readHeld();
        // Queueing is not an authority acknowledgement. The runtime owns acceptance
        // and deduplication and consumes held before the edge in one IPC message.
        return this.#ports.send({
            type: 'controls',
            generation: this.#generation,
            held,
            edge: this.#codec.encodeEdge(event, held),
        });
    }
    setAdmission(next) {
        if (this.#disposed || next.generation < this.#generation) return;
        if (next.generation === this.#generation && next.ready === this.#ready) return;
        this.#ready = false;
        this.#ports.onMovement(false);
        this.#ports.resetInputs();
        this.#generation = next.generation;
        this.#ready = next.ready;
        if (this.#ready) this.#publish(null);
    }
    dispose() {
        this.#disposed = true;
        this.#unsubscribe();
    }
}

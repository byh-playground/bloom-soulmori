import { deterministicMath as fixedMath } from '../vendor/gamekit/deterministic.js';
import { RAID_EDGE, isRaidMoving } from './network-settings.js';
import { createMultiplayerInputBridge } from '../vendor/gamekit/multiplayer.js';

const AXIS_CENTER = 128;
const AXIS_SCALE = 127;

export function neutralRaidInput() {
    return Uint8Array.of(AXIS_CENTER, AXIS_CENTER, 0);
}

function createRaidInputCodec({ actions, joystick, isActive, resonanceReady, onMovement }) {
    const sample = {};
    const held = (name) => Number(actions.sampleInto(name, sample).held);
    function readHeld() {
        if (!isActive()) {
            onMovement(false);
            return neutralRaidInput();
        }
        let x = held('right') - held('left') + joystick.x;
        let y = held('down') - held('up') + joystick.y;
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
        onMovement(isRaidMoving(packet));
        return packet;
    }
    function encodeEdge(event, packet) {
        if (!event || !isActive() || event.action !== 'dash' || event.kind === 'released')
            return null;
        const skill = !isRaidMoving(packet) && resonanceReady();
        return Uint8Array.of(
            AXIS_CENTER,
            AXIS_CENTER,
            skill ? RAID_EDGE.resonance : RAID_EDGE.roll,
        );
    }
    return { readHeld, encodeEdge };
}

// A press is encoded now, never after a hold timer or on release.
export function createRaidInput({
    actions,
    joystick,
    isActive,
    resonanceReady = () => false,
    onMovement = () => {},
    submit,
    onRejected,
}) {
    const { readHeld, encodeEdge } = createRaidInputCodec({
        actions,
        joystick,
        isActive,
        resonanceReady,
        onMovement,
    });
    return createMultiplayerInputBridge({
        actions,
        readHeld,
        encodeEdge: (event) =>
            event.action === 'dash' && event.kind !== 'released'
                ? encodeEdge(event, readHeld())
                : null,
        submit,
        onRejected,
    });
}

export function createRaidWorkerInput({
    actions,
    joystick,
    isActive,
    resetInputs,
    resonanceReady = () => false,
    onMovement = () => {},
    send,
}) {
    const codec = createRaidInputCodec({ actions, joystick, isActive, resonanceReady, onMovement });
    let generation = -1;
    let ready = false;
    let disposed = false;
    function publish(event) {
        if (!ready || disposed) return false;
        const held = codec.readHeld();
        // Queueing is not an authority acknowledgement. The runtime owns acceptance
        // and deduplication and consumes held before the edge in one IPC message.
        return send({ type: 'controls', generation, held, edge: codec.encodeEdge(event, held) });
    }
    const unsubscribe = actions.subscribe(publish);
    return {
        flush: () => publish(null),
        setAdmission(next) {
            if (disposed || next.generation < generation) return;
            if (next.generation === generation && next.ready === ready) return;
            ready = false;
            onMovement(false);
            resetInputs();
            generation = next.generation;
            ready = next.ready;
            if (ready) publish(null);
        },
        dispose() {
            disposed = true;
            unsubscribe();
        },
    };
}

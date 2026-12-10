import { createMultiplayerInputBridge } from '../vendor/gamekit/multiplayer.js';

const AXIS_CENTER = 128;
const AXIS_SCALE = 127;

export function neutralRaidInput() {
    return Uint8Array.of(AXIS_CENTER, AXIS_CENTER, 0);
}

// Held movement and one-shot dash are separate commands. Both use the existing
// three-byte input format. The command consumer owns the execution tick.
export function createRaidInput({ actions, joystick, isActive, submit, onRejected }) {
    const sample = {};
    const held = (name) => Number(actions.sampleInto(name, sample).held);
    return createMultiplayerInputBridge({
        actions,
        readHeld() {
            if (!isActive()) return neutralRaidInput();
            let x = held('right') - held('left') + joystick.x;
            let y = held('down') - held('up') + joystick.y;
            const length = Math.hypot(x, y);
            if (length > 1) {
                x /= length;
                y /= length;
            }
            return Uint8Array.of(
                Math.round(x * AXIS_SCALE) + AXIS_CENTER,
                Math.round(y * AXIS_SCALE) + AXIS_CENTER,
                0,
            );
        },
        encodeEdge(event) {
            if (isActive() && event.action === 'dash' && event.kind !== 'released') {
                return Uint8Array.of(AXIS_CENTER, AXIS_CENTER, 1);
            }
            return null;
        },
        submit,
        onRejected,
    });
}

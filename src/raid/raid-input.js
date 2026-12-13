import { RAID_EDGE, isRaidMoving } from './network-settings.js';
import { createMultiplayerInputBridge } from '../vendor/gamekit/multiplayer.js';

const AXIS_CENTER = 128;
const AXIS_SCALE = 127;

export function neutralRaidInput() {
    return Uint8Array.of(AXIS_CENTER, AXIS_CENTER, 0);
}

// Held movement and the action are separate commands. A press is encoded now,
// never after a hold timer or on release.
export function createRaidInput({
    actions,
    joystick,
    isActive,
    resonanceReady = () => false,
    onMovement = () => {},
    submit,
    onRejected,
}) {
    const sample = {};
    const held = (name) => Number(actions.sampleInto(name, sample).held);
    function readHeld() {
        if (!isActive()) {
            onMovement(false);
            return neutralRaidInput();
        }
        let x = held('right') - held('left') + joystick.x;
        let y = held('down') - held('up') + joystick.y;
        const length = Math.hypot(x, y);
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
    return createMultiplayerInputBridge({
        actions,
        readHeld,
        encodeEdge(event) {
            if (isActive() && event.action === 'dash' && event.kind !== 'released') {
                const skill = !isRaidMoving(readHeld()) && resonanceReady();
                return Uint8Array.of(
                    AXIS_CENTER,
                    AXIS_CENTER,
                    skill ? RAID_EDGE.resonance : RAID_EDGE.roll,
                );
            }
            return null;
        },
        submit,
        onRejected,
    });
}

// Shared clock boundary for the rendered head crossing and gameplay deceleration.
export const DASH_TURN_PHASE = 0.52;
const BRAKE_END = 0.62;
const PUSH_PEAK = 0.84;
// Speed as a multiple of the dash's average speed.
const BRAKE_SPEED = 0.44;
const PUSH_SPEED = 0.86;
const LAND_SPEED = 0.34;
const BRAKE_MID = (DASH_TURN_PHASE + BRAKE_END) * 0.5;
// Each smoothstep ramp integrates to the mean of its endpoint speeds.
const FRONT_SPEED =
    (1 -
        (BRAKE_MID - DASH_TURN_PHASE) * BRAKE_SPEED -
        (PUSH_PEAK - BRAKE_END) * (BRAKE_SPEED + PUSH_SPEED) * 0.5 -
        (1 - PUSH_PEAK) * (PUSH_SPEED + LAND_SPEED) * 0.5) /
    BRAKE_MID;

function integratedRamp(t, start, end) {
    const width = end - start;
    const u = Math.max(0, Math.min(1, (t - start) / width));
    return width * u ** 3 * (1 - 0.5 * u) + Math.max(0, t - end);
}

export function dashDistanceAt(progress) {
    const t = Math.max(0, Math.min(1, progress));
    if (t === 1) return 1;
    return (
        FRONT_SPEED * t +
        (BRAKE_SPEED - FRONT_SPEED) * integratedRamp(t, DASH_TURN_PHASE, BRAKE_END) +
        (PUSH_SPEED - BRAKE_SPEED) * integratedRamp(t, BRAKE_END, PUSH_PEAK) +
        (LAND_SPEED - PUSH_SPEED) * integratedRamp(t, PUSH_PEAK, 1)
    );
}

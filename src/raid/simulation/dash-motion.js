import { deterministicMath as fixedMath } from '../../vendor/gamekit/deterministic.js';
// The approved roll reaches 90° at 31.8%; dash-motion.test.js locks that phase relationship.
export const DASH_TURN_PHASE = 0.318;
const BRAKE_END = 0.52;
const FRONT_SPEED = 1.78; // multiple of the dash's average speed
const BRAKE_WIDTH = BRAKE_END - DASH_TURN_PHASE;
const BRAKE_MID = (DASH_TURN_PHASE + BRAKE_END) * 0.5;
// The integral of the normalized speed over the whole dash is one.
const TAIL_SPEED = (1 - FRONT_SPEED * BRAKE_MID) / (1 - BRAKE_MID);

export class DashMotion {
    static distanceAt(progress) {
        const t = Math.max(0, Math.min(1, progress));
        if (t === 1) return 1;
        const brake = Math.max(0, Math.min(1, (t - DASH_TURN_PHASE) / BRAKE_WIDTH));
        // Integral of smoothstep, plus the portion after the transition.
        const blended =
            BRAKE_WIDTH * fixedMath.pow(brake, 3) * (1 - brake * 0.5) + Math.max(0, t - BRAKE_END);
        return FRONT_SPEED * t + (TAIL_SPEED - FRONT_SPEED) * blended;
    }
}

import { DASH_TURN_PHASE } from './dash-motion.js';
import {
    applyRaidRenderPose,
    captureRaidRenderPose,
    RaidRenderPose,
} from './render-presentation.js';

const TAU = 2 * Math.PI;
const PARTS = ['rig', 'legL', 'legR', 'armL', 'armR', 'bowPivot'];

function smoothWindow(progress, begin, end) {
    const t = Math.max(0, Math.min(1, (progress - begin) / (end - begin)));
    return t * t * (3 - 2 * t);
}

export function sampleDashRoll(progress) {
    const t = Math.max(0, Math.min(1, progress));
    let turn;
    if (t <= DASH_TURN_PHASE) {
        // The head leans from takeoff until it is horizontal, never held upright.
        const x = t / DASH_TURN_PHASE;
        turn = 0.25 * x * (0.5 + 0.5 * x);
    } else {
        // Match the angular speed at the crossing, accelerate into the tuck,
        // and arrive upright with zero angular speed.
        const x = (t - DASH_TURN_PHASE) / (1 - DASH_TURN_PHASE);
        const tangent = (1 - DASH_TURN_PHASE) / (2 * DASH_TURN_PHASE);
        turn = 0.25 + 0.75 * (x * x * (3 - 2 * x) + tangent * x * (1 - x) ** 2);
    }
    return {
        angle: TAU * turn,
        extension: smoothWindow(t, 0, 0.12) * (1 - smoothWindow(t, 0.3, DASH_TURN_PHASE)),
        tuck: smoothWindow(t, DASH_TURN_PHASE, 0.75) * (1 - smoothWindow(t, 0.87, 1)),
    };
}

// The original linear rig pose is still the clock sampled by local/remote prediction.
// Shape this sample after correction or interpolation, then restore the exact game pose.
export function createDashRollPresentation() {
    const originals = new WeakMap();
    const applied = [];
    return {
        apply(unit) {
            const { rig, legL, legR, armL, armR, bowPivot } = unit;
            const raw = rig.rotation.x / TAU;
            const progress = ((raw % 1) + 1) % 1;
            if (progress < 1e-6 || progress > 1 - 1e-6) return;
            let poses = originals.get(unit);
            if (!poses) {
                poses = PARTS.map(() => new RaidRenderPose());
                originals.set(unit, poses);
            }
            for (let i = 0; i < PARTS.length; i++) {
                captureRaidRenderPose(poses[i], unit[PARTS[i]]);
            }
            applied.push(unit);

            const { angle, extension, tuck } = sampleDashRoll(progress);
            rig.rotation.x = angle;
            rig.position.y = 0.9 * (1 - Math.cos(angle));
            rig.position.z = -0.9 * Math.sin(angle);
            rig.scale.y *= 1 + 0.1 * extension - 0.24 * tuck;
            const straighten = Math.min(1, extension + tuck);
            for (const leg of [legL, legR]) {
                leg.rotation.x *= 1 - straighten;
                leg.rotation.x -= 0.18 * extension + 1.1 * tuck;
                leg.position.y += 0.48 * tuck - 0.08 * extension;
                leg.position.z += 0.36 * tuck - 0.1 * extension;
            }
            armL.position.x += 0.17 * tuck;
            armR.position.x -= 0.17 * tuck;
            for (const arm of [armL, armR]) {
                arm.position.y += 0.1 * tuck;
                arm.position.z += 0.22 * tuck - 0.1 * extension;
                arm.rotation.x -= 0.64 * tuck;
            }
            bowPivot.position.z -= 0.2 * tuck;
            bowPivot.rotation.x -= 0.55 * tuck;
        },
        restore() {
            for (const unit of applied) {
                const poses = originals.get(unit);
                for (let i = 0; i < PARTS.length; i++) {
                    applyRaidRenderPose(unit[PARTS[i]], poses[i]);
                }
            }
            applied.length = 0;
        },
    };
}

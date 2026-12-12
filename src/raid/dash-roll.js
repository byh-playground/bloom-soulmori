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
    // Ease in late and brake into the landing. Peak rotational speed at ~77%.
    const t = Math.max(0, Math.min(1, progress));
    const phase = t * t;
    return {
        angle: TAU * phase * phase * (3 - 2 * phase),
        extension: smoothWindow(t, 0, 0.12) * (1 - smoothWindow(t, 0.26, 0.53)),
        tuck: smoothWindow(t, 0.35, 0.72) * (1 - smoothWindow(t, 0.87, 1)),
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

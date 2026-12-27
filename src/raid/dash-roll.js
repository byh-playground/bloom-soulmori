import { deterministicMath as fixedMath } from '../vendor/gamekit/deterministic.js';
import { angleDelta } from '../vendor/gamekit/input.js';
import { InstanceLayer } from '../vendor/gamekit/three-kit.js';
import {
    applyRaidRenderPose,
    captureRaidRenderPose,
    RaidRenderPose,
} from './render-presentation.js';

const TAU = 2 * Math.PI;
const DEG = Math.PI / 180;
const PARTS = ['root', 'rig', 'legL', 'legR', 'armL', 'armR', 'bowPivot'];
export const DASH_ROLL_RECOVERY_MS = 120;

// Phase, angle, width, height, depth, pivot height, tuck. Only the rendered rig uses these.
const ROLL = [
    [0, -8, 1.15, 0.82, 1.09, 0, 0],
    [0.12, -15, 1.25, 0.73, 1.13, 0, 0],
    [0.27, 66, 0.83, 1.24, 0.91, 0.7, 0],
    [0.39, 126, 0.88, 1.1, 0.93, 1, 0.65],
    [0.67, 285, 0.92, 0.81, 0.92, 1, 1],
    [0.82, 344, 0.95, 0.96, 0.96, 0.55, 0.52],
    [0.95, 375, 1.3, 0.7, 1.16, 0, 0],
    [1, 375, 1.3, 0.7, 1.16, 0, 0],
];
const RECOVERY = [
    [0, 375, 1.3, 0.7, 1.16, 0, 0],
    [0.44, 357, 0.95, 1.07, 0.97, 0, 0],
    [1, 360, 1, 1, 1, 0, 0],
];

export class DashRollPose {
    #originals = new WeakMap();
    #applied = [];
    static sample(progress, recovery = false) {
        const rows = recovery ? RECOVERY : ROLL;
        const t = Math.max(0, Math.min(1, progress));
        let i = 1;
        while (i < rows.length - 1 && t > rows[i][0]) i++;
        const [from, to] = [rows[i - 1], rows[i]];
        const v = (t - from[0]) / (to[0] - from[0]);
        const ease = v * v * (3 - 2 * v);
        const at = (field, u = ease) => from[field] + (to[field] - from[field]) * u;
        return {
            angle: at(1, !recovery && i >= 2 && i <= 5 ? v : ease) * DEG,
            sx: at(2),
            sy: at(3),
            sz: at(4),
            pivot: at(5),
            tuck: at(6),
        };
    }

    // Read the corrected/interpolated pose, transform presentation only, then restore it.
    apply(unit, recovering, recovered) {
        const { root, rig, legL, legR, armL, armR, bowPivot } = unit;
        const raw = rig.rotation.x / TAU;
        const progress = ((raw % 1) + 1) % 1;
        const roll = !recovering || (progress > 0.58 && progress < 1 - 1e-6);
        let poses = this.#originals.get(unit);
        if (!poses) {
            poses = PARTS.map(() => new RaidRenderPose());
            this.#originals.set(unit, poses);
        }
        for (let i = 0; i < PARTS.length; i++) {
            captureRaidRenderPose(poses[i], unit[PARTS[i]]);
        }
        this.#applied.push(unit);
        // Land along the roll axis, then blend only the visible facing.
        // Foot movement and the first shot still use the normal simulation pose.
        if (!roll && unit.recoilAnim <= 0.1) {
            const dashYaw = fixedMath.atan2(unit.dashDirection.x, unit.dashDirection.z);
            const turn = 1 - recovered * recovered * (3 - 2 * recovered);
            root.rotation.y -= angleDelta(root.rotation.y, dashYaw) * turn;
        }

        const { angle, sx, sy, sz, pivot, tuck } = DashRollPose.sample(
            roll ? progress : recovered,
            !roll,
        );
        const s = fixedMath.sin(angle);
        // T(pivot) * R * S * T(-pivot): feet on the floor, torso axis in the air.
        rig.rotation.x = angle;
        rig.position.y = pivot * (1 - sy * fixedMath.cos(angle)) + 0.2 * Math.abs(s) * (1 - pivot);
        rig.position.z = -pivot * sy * s;
        rig.scale.x *= sx;
        rig.scale.y *= sy;
        rig.scale.z *= sz;
        for (const leg of [legL, legR]) {
            leg.rotation.x = leg.rotation.x * (1 - tuck) - 1.22 * tuck;
            leg.position.y += 0.5 * tuck;
            leg.position.z += 0.4 * tuck;
        }
        armL.position.x += 0.2 * tuck;
        armR.position.x -= 0.2 * tuck;
        for (const arm of [armL, armR]) {
            arm.position.y += 0.15 * tuck;
            arm.position.z += 0.21 * tuck;
            arm.rotation.x -= 0.8 * tuck;
        }
        bowPivot.position.z -= 0.28 * tuck;
        bowPivot.rotation.x -= 0.7 * tuck;
        return roll ? progress : null;
    }
    restore() {
        for (const unit of this.#applied) {
            const poses = this.#originals.get(unit);
            for (let i = 0; i < PARTS.length; i++) {
                applyRaidRenderPose(unit[PARTS[i]], poses[i]);
            }
        }
        this.#applied.length = 0;
    }
}

// Local readability cue only: two old head/body/leg silhouettes in one depth-tested batch.
export class DashRollTrail {
    #partsPerGhost;
    #layer;
    #tint;
    #history;
    #cursor;
    #previousProgress;
    #clock;
    #fadeMs;
    constructor(three, scene, geometry) {
        this.#partsPerGhost = 4;
        this.#layer = new InstanceLayer(three, { geometry, capacity: 2 * this.#partsPerGhost });
        this.#layer.mesh.name = 'Raid Dash Afterimages';
        scene.add(this.#layer.mesh);
        this.#tint = new three.Color(0x93dcff);
        this.#history = Array.from({ length: 3 }, () => ({
            stamp: -Infinity,
            matrices: Array.from({ length: this.#partsPerGhost }, () => new three.Matrix4()),
        }));
        this.#cursor = 0;
        this.#previousProgress = null;
        this.#clock = -Infinity;
        this.#fadeMs = 108;
    }
    draw(unit, progress, now) {
        if (
            now < this.#clock ||
            !unit.root.visible ||
            unit.hp <= 0 ||
            (progress !== null &&
                this.#previousProgress !== null &&
                progress < this.#previousProgress)
        ) {
            for (const slot of this.#history) slot.stamp = -Infinity;
        }
        this.#layer.begin();
        for (let i = 1; i <= 2; i++) {
            const ghost = this.#history[(this.#cursor + i) % this.#history.length];
            const age = now - ghost.stamp;
            if (age < 18 || age >= this.#fadeMs) continue;
            for (const matrix of ghost.matrices)
                this.#layer.add(matrix, this.#tint, 0.34 * (1 - age / this.#fadeMs));
        }
        this.#layer.end();
        const last =
            this.#history[(this.#cursor + this.#history.length - 1) % this.#history.length];
        if (progress !== null && progress >= 0.17 && progress <= 0.74 && now - last.stamp >= 37) {
            const slot = this.#history[this.#cursor];
            const parts = [unit.head, unit.body, unit.legL, unit.legR];
            unit.root.updateWorldMatrix(false, true);
            for (let i = 0; i < this.#partsPerGhost; i++)
                slot.matrices[i].copy(parts[i].matrixWorld);
            slot.stamp = now;
            this.#cursor = (this.#cursor + 1) % this.#history.length;
        }
        this.#previousProgress = progress;
        this.#clock = now;
    }
}

import { deterministicMath as fixedMath } from '../vendor/gamekit/deterministic.js';
import { createGait } from '../vendor/gamekit/procedural-motion.js';
import { solveTwoBone } from '../vendor/gamekit/kinematics.js';

const forward = { x: 0, y: 0, z: 1 };
const periodMs = 95;

function poseLeg(foot, root, sin, cos, flight, down) {
    const { leg, p, team } = foot;
    const [thigh, shin, knee, boot] = leg.children;
    const dx = p.x - root.x,
        dz = p.z - root.z;
    const ankle = {
        x: dx * cos - dz * sin - leg.position.x,
        y: p.y + 0.55 - leg.position.y + flight * (team ? 0.42 : 0.2),
        z: dx * sin + dz * cos + flight * (team ? -0.75 : 0.48),
    };
    const { joint, end } = solveTwoBone({ x: 0, y: 0, z: 0 }, ankle, forward, 1.1, 1.22);
    // Keep checkpoint leg rotation intact. Only the visible children cancel the legacy swing.
    const inverse = leg.quaternion.clone().invert();
    knee.position.copy(joint).applyQuaternion(inverse);
    boot.position.copy(end).applyQuaternion(inverse);
    knee.quaternion.copy(inverse);
    boot.quaternion.copy(inverse);
    thigh.position.copy(knee.position).multiplyScalar(0.5);
    shin.position.lerpVectors(knee.position, boot.position, 0.5);
    const axis = knee.position.clone();
    thigh.quaternion.setFromUnitVectors(down, axis.normalize());
    shin.quaternion.setFromUnitVectors(
        down,
        axis.subVectors(boot.position, knee.position).normalize(),
    );
}

export function createGiantGait(boss) {
    const feet = [boss.leftLeg, boss.rightLeg].map((leg, team) => ({ leg, team }));
    const root = boss.root.position;
    const previous = root.clone();
    const center = root.clone();
    const down = root.clone().set(0, -1, 0);
    let last, sin, cos;
    const home = ({ leg }) => ({
        x: center.x + leg.position.x * cos,
        y: 0,
        z: center.z - leg.position.x * sin,
    });
    const hip = (foot) => ({ ...home(foot), y: 1.65 });
    const state = { next: 0 };
    const gait = createGait(feet, {
        periodMs,
        lift: 0.4,
        threshold: 0.18,
        maxReach: 2.32,
        root: hip,
        home,
        state,
    });
    function reset() {
        state.next = 0;
        for (const foot of feet) {
            foot.p = home(foot);
            foot.swing = null;
        }
    }
    return ({ seconds, flight }) => {
        const dt = (seconds - last) * 1000;
        sin = fixedMath.sin(boss.root.rotation.y);
        cos = fixedMath.cos(boss.root.rotation.y);
        // Subdivide long display frames so an ordinary chase never becomes a teleport.
        center.copy(root);
        if (
            last === undefined ||
            dt < 0 ||
            dt > 250 ||
            flight ||
            root.y > 0.01 ||
            previous.distanceTo(root) > 0.25 + dt * 0.014
        ) {
            reset();
        } else if (dt > 0) {
            const lead = Math.min((1.4 * periodMs) / dt, 1.45 / (root.distanceTo(previous) || 1));
            const count = Math.ceil(dt / 10);
            for (let i = 1; i <= count; i++) {
                center.lerpVectors(previous, root, i / count);
                gait.step(dt / count, (foot) => {
                    const target = home(foot);
                    target.x += (root.x - previous.x) * lead;
                    target.z += (root.z - previous.z) * lead;
                    return target;
                });
                if (!gait.canMove(hip)) reset();
            }
        }
        for (const foot of feet) poseLeg(foot, root, sin, cos, flight, down);
        const shift = feet[0].p.y - feet[1].p.y;
        boss.torso.position.x += shift * 0.35;
        boss.torso.position.y -= Math.abs(shift) * 0.16;
        previous.copy(root);
        last = seconds;
    };
}

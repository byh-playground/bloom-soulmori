import { deterministicMath as fixedMath } from '../vendor/gamekit/deterministic.js';
import { createGait } from '../vendor/gamekit/procedural-motion.js';
import { solveTwoBone } from '../vendor/gamekit/kinematics.js';

const forward = { x: 0, y: 0, z: 1 };
const periodMs = 95;

export class GiantGait {
    #feet;
    #root;
    #previous;
    #center;
    #down;
    #last;
    #sin;
    #cos;
    #gait;
    #boss;
    #state = { next: 0 };
    constructor(boss) {
        this.#boss = boss;
        this.#feet = [boss.leftLeg, boss.rightLeg].map((leg, team) => ({ leg, team }));
        this.#root = boss.root.position;
        this.#previous = this.#root.clone();
        this.#center = this.#root.clone();
        this.#down = this.#root.clone().set(0, -1, 0);
        this.#gait = createGait(this.#feet, {
            periodMs,
            lift: 0.4,
            threshold: 0.18,
            maxReach: 2.32,
            root: this.#hip,
            home: this.#home,
            state: this.#state,
        });
    }
    #home = ({ leg }) => ({
        x: this.#center.x + leg.position.x * this.#cos,
        y: 0,
        z: this.#center.z - leg.position.x * this.#sin,
    });
    #hip = (foot) => ({ ...this.#home(foot), y: 1.65 });
    #reset() {
        this.#state.next = 0;
        for (const foot of this.#feet) {
            foot.p = this.#home(foot);
            foot.swing = null;
        }
    }
    #poseLeg(foot, flight) {
        const { leg, p, team } = foot;
        const [thigh, shin, knee, boot] = leg.children;
        const dx = p.x - this.#root.x,
            dz = p.z - this.#root.z;
        const ankle = {
            x: dx * this.#cos - dz * this.#sin - leg.position.x,
            y: p.y + 0.55 - leg.position.y + flight * (team ? 0.42 : 0.2),
            z: dx * this.#sin + dz * this.#cos + flight * (team ? -0.75 : 0.48),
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
        thigh.quaternion.setFromUnitVectors(this.#down, axis.normalize());
        shin.quaternion.setFromUnitVectors(
            this.#down,
            axis.subVectors(boot.position, knee.position).normalize(),
        );
    }
    advance({ seconds, flight }) {
        const dt = (seconds - this.#last) * 1000;
        this.#sin = fixedMath.sin(this.#boss.root.rotation.y);
        this.#cos = fixedMath.cos(this.#boss.root.rotation.y);
        // Subdivide long display frames so an ordinary chase never becomes a teleport.
        this.#center.copy(this.#root);
        if (
            this.#last === undefined ||
            dt < 0 ||
            dt > 250 ||
            flight ||
            this.#root.y > 0.01 ||
            this.#previous.distanceTo(this.#root) > 0.25 + dt * 0.014
        ) {
            this.#reset();
        } else if (dt > 0) {
            const lead = Math.min(
                (1.4 * periodMs) / dt,
                1.45 / (this.#root.distanceTo(this.#previous) || 1),
            );
            const count = Math.ceil(dt / 10);
            for (let i = 1; i <= count; i++) {
                this.#center.lerpVectors(this.#previous, this.#root, i / count);
                this.#gait.step(dt / count, (foot) => {
                    const target = this.#home(foot);
                    target.x += (this.#root.x - this.#previous.x) * lead;
                    target.z += (this.#root.z - this.#previous.z) * lead;
                    return target;
                });
                if (!this.#gait.canMove(this.#hip)) this.#reset();
            }
        }
        for (const foot of this.#feet) this.#poseLeg(foot, flight);
        const shift = this.#feet[0].p.y - this.#feet[1].p.y;
        this.#boss.torso.position.x += shift * 0.35;
        this.#boss.torso.position.y -= Math.abs(shift) * 0.16;
        this.#previous.copy(this.#root);
        this.#last = seconds;
    }
}

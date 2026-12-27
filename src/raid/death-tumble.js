import { applyRaidRenderPose, captureRaidRenderPose } from './render-presentation.js';

const turn = Math.PI * 2;
class TumbleTiming {
    static clamp(x) {
        return Math.min(1, Math.max(0, x));
    }
    static arc(x) {
        return 4 * x * (1 - x);
    }
    static ease(x) {
        const t = TumbleTiming.clamp(x);
        return t * t * (3 - 2 * t);
    }
}
class TumbleParts {
    static bindDeathParts(unit, saved) {
        const groups = new Map();
        for (const node of unit.rig.children) {
            const name = node === unit.bowPivot ? 'bow' : node.userData.tumble;
            const key = name === 'ear' || name === 'scarf' || !name ? 'body' : name;
            if (!groups.has(key)) groups.set(key, []);
            groups.get(key).push({ node, pose: {} });
        }
        const state = {
            rig: unit.rig,
            pose: {},
            together: { pieces: Array.from(groups.values()).flat() },
            groups: Array.from(groups, ([key, pieces]) => ({ key, pieces })),
        };
        saved.set(unit.rig, state);
        return state;
    }

    static saveAppliedPose(state, rig) {
        captureRaidRenderPose(state.pose, rig);
        for (const group of state.groups) {
            for (const { node, pose } of group.pieces) captureRaidRenderPose(pose, node);
        }
    }
}

// Exact support of a unit cube transformed into rig space. This includes
// both tips of the rotating bow and the hat brim, even on a bounce.
class TumbleTransform {
    static #bottom(transform) {
        const m = transform.elements;
        return m[13] - 0.5 * (Math.abs(m[1]) + Math.abs(m[5]) + Math.abs(m[9]));
    }

    from;
    to;
    scale;
    angles;
    #spin;
    #matrix;
    constructor(THREE) {
        this.from = new THREE.Vector3();
        this.to = new THREE.Vector3();
        this.scale = new THREE.Vector3();
        this.#spin = new THREE.Quaternion();
        this.angles = new THREE.Euler();
        this.#matrix = new THREE.Matrix4();
    }

    poseGroup(group, height) {
        const { from, to, scale, angles } = this,
            spin = this.#spin,
            matrix = this.#matrix;
        spin.setFromEuler(angles);
        let low = Infinity;
        for (const { node } of group.pieces) {
            node.position.sub(from).multiply(scale).applyQuaternion(spin).add(to);
            node.quaternion.premultiply(spin);
            node.scale.multiply(scale);
            node.updateMatrix();
            if (node.isMesh) low = Math.min(low, TumbleTransform.#bottom(node.matrix));
            else {
                for (const child of node.children) {
                    if (!child.visible) continue;
                    child.updateMatrix();
                    low = Math.min(
                        low,
                        TumbleTransform.#bottom(matrix.multiplyMatrices(node.matrix, child.matrix)),
                    );
                }
            }
        }
        const lift = Math.max(-low, height);
        for (const { node } of group.pieces) node.position.y += lift;
    }

    bend(node, x, y, z, tilt) {
        const { from, angles } = this,
            spin = this.#spin;
        from.set(x, y, z);
        spin.setFromEuler(angles.set(0, 0, tilt));
        node.position.sub(from).applyQuaternion(spin).add(from);
        node.quaternion.premultiply(spin);
    }
}

class TumblePoses {
    #transform;
    #shove;
    constructor(THREE, shove) {
        this.#transform = new TumbleTransform(THREE);
        this.#shove = shove;
    }
    swayAccessories(group, air, land, hop, skip, roll) {
        const wobble = 0.46 * air + 0.81 * land - 0.46 * hop + 0.23 * skip;
        for (const { node } of group.pieces) {
            if (node.userData.tumble === 'ear') {
                const side = Math.sign(node.position.x);
                this.#transform.bend(node, side * 0.269, 1.915, 0, -side * (wobble + 0.2 * roll));
            } else if (node.userData.tumble === 'scarf') {
                this.#transform.bend(node, 0.35, 0.92, -0.17, wobble * 1.3 - 0.69 * roll);
            }
        }
    }

    bodyPose(unit, group, ms, reduced) {
        const { from, to, scale, angles } = this.#transform,
            shove = this.#shove;
        const hit = reduced ? 0 : TumbleTiming.arc(TumbleTiming.clamp(ms / 104));
        const flight = TumbleTiming.clamp((ms - 52) / 368);
        const hop = reduced ? 0 : TumbleTiming.arc(TumbleTiming.clamp((ms - 420) / 174));
        const skip = reduced ? 0 : TumbleTiming.arc(TumbleTiming.clamp((ms - 594) / 109));
        const air = reduced ? 0 : TumbleTiming.arc(flight);
        const roll = reduced ? TumbleTiming.ease(ms / 330) : TumbleTiming.ease(flight);
        const land = reduced ? 0 : Math.max(0, 1 - Math.abs(ms - 420) / 57);
        const tuck = Math.min(1, air * 1.7);
        const kick = reduced ? 0 : tuck * Math.sin(flight * turn);
        const spread = hit * 0.35 + roll * 0.9 + tuck * 0.8;
        this.#transform.bend(unit.armL, -0.34, 0.91, 0, -spread);
        this.#transform.bend(unit.armR, 0.34, 0.91, 0, spread);
        unit.armL.position.x -= 0.17 * roll;
        unit.armR.position.x += 0.17 * roll;
        unit.armL.position.y -= 0.16 * roll;
        unit.armR.position.y -= 0.16 * roll;
        unit.legL.rotation.x = unit.legL.rotation.x * (1 - roll) - kick - 0.36 * hop;
        unit.legR.rotation.x = unit.legR.rotation.x * (1 - roll) + kick;
        this.#transform.bend(unit.legL, -0.15, 0.36, 0, -roll * 0.38);
        this.#transform.bend(unit.legR, 0.15, 0.36, 0, roll * 0.38);
        if (!reduced) this.swayAccessories(group, air, land, hop, skip, roll);
        from.set(0, 1, 0);
        const distance = reduced ? 0 : 1.03 * roll + 0.21 * hop + 0.11 * skip;
        to.set(shove.x * distance, 0, shove.z * distance);
        const pitch = -(reduced ? 0.25 : 1.25) * turn * roll + 0.23 * hit + 0.25 * hop - 0.1 * skip;
        angles.set(pitch, 0, -kick * 0.22, 'YXZ');
        scale.set(1 + hit * 0.25 + land * 0.21, 1 - hit * 0.32 + land * 0.1, 1 - land * 0.42);
        // Drive the centre along a parabola rather than following the rapidly
        // changing support height of each corner as the body rotates.
        const height = (1 - roll) * scale.y + roll * scale.z * 0.47;
        this.#transform.poseGroup(group, height + air * 1.18 + hop * 0.45 + skip * 0.14);
    }

    #poseHat(hat, feather, t, travel, rotation) {
        const { from, to, angles } = this.#transform;
        const flutter = feather ? Math.sin(t * turn * 1.6) : 0;
        from.set(feather ? -0.44 : 0, feather ? 2.12 : 1.8, 0);
        to.set(from.x - (feather ? 0.69 : 1.47) * travel + flutter * 0.26, 0, -1.27 * travel);
        angles.set(
            hat ? turn * rotation : 0,
            t * 1.12,
            feather ? t * 0.82 + flutter * 0.64 : 0.35 * TumbleTiming.arc(t),
        );
    }
    #poseGear(bow, t, travel, rotation) {
        const { from, to, angles } = this.#transform;
        const side = bow ? -1 : 1;
        from.set(bow ? -0.47 : -0.39, bow ? 0.84 : 0.7, bow ? 0.52 : -0.405);
        to.set(from.x + (side * 1.66 - from.x) * travel, 0, from.z + (0.87 - from.z) * travel);
        angles.set(0, side * 0.59 * t, side * turn * (bow ? 1.25 : 0.75) * rotation);
    }
    propPose(group, ms) {
        const { from, scale } = this.#transform;
        const hat = group.key === 'hat',
            feather = group.key === 'feather';
        const bow = group.key === 'bow';
        const t = TumbleTiming.clamp((ms - 45) / (feather ? 673 : hat ? 506 : bow ? 406 : 456));
        const travel = t * (2 - t);
        const rotation = t * (1.65 - 0.65 * t);
        scale.setScalar(1);
        if (hat || feather) this.#poseHat(hat, feather, t, travel, rotation);
        else this.#poseGear(bow, t, travel, rotation);
        const height = feather ? 1.07 : hat ? 1.24 : bow ? 1.45 : 1.16;
        this.#transform.poseGroup(group, from.y * (1 - t) + height * TumbleTiming.arc(t));
    }
}

// Rebuild the pose from the presented death clock. The temporary transforms are restored after the frame.
export class DeathTumble {
    #saved = new WeakMap();
    #applied = [];
    #shove;
    #inverse;
    #poses;
    constructor(THREE) {
        this.#shove = new THREE.Vector3();
        this.#inverse = new THREE.Quaternion();
        this.#poses = new TumblePoses(THREE, this.#shove);
    }
    apply(unit, elapsedMs, direction, reduced) {
        const state = this.#saved.get(unit.rig) ?? TumbleParts.bindDeathParts(unit, this.#saved);
        const shove = this.#shove,
            inverse = this.#inverse;
        TumbleParts.saveAppliedPose(state, unit.rig);
        this.#applied.push(state);
        if (direction)
            shove.copy(direction).applyQuaternion(inverse.copy(unit.root.quaternion).invert());
        else shove.set(0, 0, -1);
        shove.y = 0;
        if (shove.lengthSq() < 1e-8) shove.set(0, 0, -1);
        shove.normalize();
        const ms = Math.max(0, Math.min(elapsedMs, 800));
        unit.rig.rotation.set(0, 0, 0);
        unit.rig.position.set(0, 0, 0);
        unit.rig.scale.setScalar(1 - 0.98 * TumbleTiming.ease((ms - 706) / 94));
        if (reduced) {
            this.#poses.bodyPose(unit, state.together, ms, true);
            return;
        }
        for (const group of state.groups) {
            if (group.key === 'body') this.#poses.bodyPose(unit, group, ms, false);
            else this.#poses.propPose(group, ms);
        }
    }
    restore() {
        for (const state of this.#applied) {
            applyRaidRenderPose(state.rig, state.pose);
            for (const group of state.groups) {
                for (const { node, pose } of group.pieces) applyRaidRenderPose(node, pose);
            }
        }
        this.#applied.length = 0;
    }
}
export function createDeathTumble(THREE) {
    return new DeathTumble(THREE);
}

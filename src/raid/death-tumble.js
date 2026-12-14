import { applyRaidRenderPose, captureRaidRenderPose } from './render-presentation.js';

const turn = Math.PI * 2;
const clamp = (x) => Math.min(1, Math.max(0, x));
const arc = (x) => 4 * x * (1 - x);
function ease(x) {
    const t = clamp(x);
    return t * t * (3 - 2 * t);
}

function bindDeathParts(unit, saved) {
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

// Exact support of a unit cube transformed into rig space. This includes
// both tips of the rotating bow and the hat brim, even on a bounce.
function bottom(transform) {
    const m = transform.elements;
    return m[13] - 0.5 * (Math.abs(m[1]) + Math.abs(m[5]) + Math.abs(m[9]));
}

function makeTumbleTransform(THREE) {
    const from = new THREE.Vector3();
    const to = new THREE.Vector3();
    const scale = new THREE.Vector3();
    const spin = new THREE.Quaternion();
    const angles = new THREE.Euler();
    const matrix = new THREE.Matrix4();

    function poseGroup(group, height) {
        spin.setFromEuler(angles);
        let low = Infinity;
        for (const { node } of group.pieces) {
            node.position.sub(from).multiply(scale).applyQuaternion(spin).add(to);
            node.quaternion.premultiply(spin);
            node.scale.multiply(scale);
            node.updateMatrix();
            if (node.isMesh) low = Math.min(low, bottom(node.matrix));
            else {
                for (const child of node.children) {
                    if (!child.visible) continue;
                    child.updateMatrix();
                    low = Math.min(low, bottom(matrix.multiplyMatrices(node.matrix, child.matrix)));
                }
            }
        }
        const lift = Math.max(-low, height);
        for (const { node } of group.pieces) node.position.y += lift;
    }

    function bend(node, x, y, z, tilt) {
        from.set(x, y, z);
        spin.setFromEuler(angles.set(0, 0, tilt));
        node.position.sub(from).applyQuaternion(spin).add(from);
        node.quaternion.premultiply(spin);
    }

    return { from, to, scale, angles, bend, poseGroup };
}

function swayAccessories(group, bend, air, land, hop, skip, roll) {
    const wobble = 0.46 * air + 0.81 * land - 0.46 * hop + 0.23 * skip;
    for (const { node } of group.pieces) {
        if (node.userData.tumble === 'ear') {
            const side = Math.sign(node.position.x);
            bend(node, side * 0.269, 1.915, 0, -side * (wobble + 0.2 * roll));
        } else if (node.userData.tumble === 'scarf') {
            bend(node, 0.35, 0.92, -0.17, wobble * 1.3 - 0.69 * roll);
        }
    }
}

function saveAppliedPose(state, rig) {
    captureRaidRenderPose(state.pose, rig);
    for (const group of state.groups) {
        for (const { node, pose } of group.pieces) captureRaidRenderPose(pose, node);
    }
}

function createTumblePoses(THREE, shove) {
    const { from, to, scale, angles, bend, poseGroup } = makeTumbleTransform(THREE);
    function bodyPose(unit, group, ms, reduced) {
        const hit = reduced ? 0 : arc(clamp(ms / 104));
        const flight = clamp((ms - 52) / 368);
        const hop = reduced ? 0 : arc(clamp((ms - 420) / 174));
        const skip = reduced ? 0 : arc(clamp((ms - 594) / 109));
        const air = reduced ? 0 : arc(flight);
        const roll = reduced ? ease(ms / 330) : ease(flight);
        const land = reduced ? 0 : Math.max(0, 1 - Math.abs(ms - 420) / 57);
        const tuck = Math.min(1, air * 1.7);
        const kick = reduced ? 0 : tuck * Math.sin(flight * turn);
        const spread = hit * 0.35 + roll * 0.9 + tuck * 0.8;
        bend(unit.armL, -0.34, 0.91, 0, -spread);
        bend(unit.armR, 0.34, 0.91, 0, spread);
        unit.armL.position.x -= 0.17 * roll;
        unit.armR.position.x += 0.17 * roll;
        unit.armL.position.y -= 0.16 * roll;
        unit.armR.position.y -= 0.16 * roll;
        unit.legL.rotation.x = unit.legL.rotation.x * (1 - roll) - kick - 0.36 * hop;
        unit.legR.rotation.x = unit.legR.rotation.x * (1 - roll) + kick;
        bend(unit.legL, -0.15, 0.36, 0, -roll * 0.38);
        bend(unit.legR, 0.15, 0.36, 0, roll * 0.38);
        if (!reduced) swayAccessories(group, bend, air, land, hop, skip, roll);
        from.set(0, 1, 0);
        const distance = reduced ? 0 : 1.03 * roll + 0.21 * hop + 0.11 * skip;
        to.set(shove.x * distance, 0, shove.z * distance);
        const pitch = -(reduced ? 0.25 : 1.25) * turn * roll + 0.23 * hit + 0.25 * hop - 0.1 * skip;
        angles.set(pitch, 0, -kick * 0.22, 'YXZ');
        scale.set(1 + hit * 0.25 + land * 0.21, 1 - hit * 0.32 + land * 0.1, 1 - land * 0.42);
        // Drive the centre along a parabola rather than following the rapidly
        // changing support height of each corner as the body rotates.
        const height = (1 - roll) * scale.y + roll * scale.z * 0.47;
        poseGroup(group, height + air * 1.18 + hop * 0.45 + skip * 0.14);
    }

    function poseHat(hat, feather, t, travel, rotation) {
        const flutter = feather ? Math.sin(t * turn * 1.6) : 0;
        from.set(feather ? -0.44 : 0, feather ? 2.12 : 1.8, 0);
        to.set(from.x - (feather ? 0.69 : 1.47) * travel + flutter * 0.26, 0, -1.27 * travel);
        angles.set(
            hat ? turn * rotation : 0,
            t * 1.12,
            feather ? t * 0.82 + flutter * 0.64 : 0.35 * arc(t),
        );
    }
    function poseGear(bow, t, travel, rotation) {
        const side = bow ? -1 : 1;
        from.set(bow ? -0.47 : -0.39, bow ? 0.84 : 0.7, bow ? 0.52 : -0.405);
        to.set(from.x + (side * 1.66 - from.x) * travel, 0, from.z + (0.87 - from.z) * travel);
        angles.set(0, side * 0.59 * t, side * turn * (bow ? 1.25 : 0.75) * rotation);
    }
    function propPose(group, ms) {
        const hat = group.key === 'hat',
            feather = group.key === 'feather';
        const bow = group.key === 'bow';
        const t = clamp((ms - 45) / (feather ? 673 : hat ? 506 : bow ? 406 : 456));
        const travel = t * (2 - t);
        const rotation = t * (1.65 - 0.65 * t);
        scale.setScalar(1);
        if (hat || feather) poseHat(hat, feather, t, travel, rotation);
        else poseGear(bow, t, travel, rotation);
        const height = feather ? 1.07 : hat ? 1.24 : bow ? 1.45 : 1.16;
        poseGroup(group, from.y * (1 - t) + height * arc(t));
    }

    return { bodyPose, propPose };
}

// Rebuild the pose from the presented death clock. The temporary transforms are restored after the frame.
export function createDeathTumble(THREE) {
    const saved = new WeakMap();
    const applied = [];
    const shove = new THREE.Vector3();
    const inverse = new THREE.Quaternion();
    const { bodyPose, propPose } = createTumblePoses(THREE, shove);
    return {
        apply(unit, elapsedMs, direction, reduced) {
            const state = saved.get(unit.rig) ?? bindDeathParts(unit, saved);
            saveAppliedPose(state, unit.rig);
            applied.push(state);
            if (direction)
                shove.copy(direction).applyQuaternion(inverse.copy(unit.root.quaternion).invert());
            else shove.set(0, 0, -1);
            shove.y = 0;
            if (shove.lengthSq() < 1e-8) shove.set(0, 0, -1);
            shove.normalize();
            const ms = Math.max(0, Math.min(elapsedMs, 800));
            unit.rig.rotation.set(0, 0, 0);
            unit.rig.position.set(0, 0, 0);
            unit.rig.scale.setScalar(1 - 0.98 * ease((ms - 706) / 94));
            if (reduced) {
                bodyPose(unit, state.together, ms, true);
                return;
            }
            for (const group of state.groups) {
                if (group.key === 'body') bodyPose(unit, group, ms, false);
                else propPose(group, ms);
            }
        },
        restore() {
            for (const state of applied) {
                applyRaidRenderPose(state.rig, state.pose);
                for (const group of state.groups) {
                    for (const { node, pose } of group.pieces) applyRaidRenderPose(node, pose);
                }
            }
            applied.length = 0;
        },
    };
}

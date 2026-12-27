import { createVoxelRig } from './voxel-rig.js';

// A split toe is yawed by ±0.08 before the entire leg pitches around X.
const toeDepth = (1.04 * Math.cos(0.08) + 0.431 * Math.sin(0.08)) / 2;

const sides = [-1, 1];

// Stonehorn faces +Z. Its detached pose rig drives a single opaque box batch.
export class BoarRig {
    #resources;
    #pose = {};
    constructor(view, resources) {
        this.root = view.root;
        this.probes = view.probes;
        this.#resources = resources;
        this.animate = this.animate.bind(this);
        this.animate();
    }
    static #smooth(value) {
        const t = Math.max(0, Math.min(1, value));
        return t * t * (3 - 2 * t);
    }
    static #boarPalette(silver) {
        const chestnut = silver ? 0x596781 : 0x983f29,
            rust = silver ? 0x879bb4 : 0xb34c2e,
            mahogany = silver ? 0x344257 : 0x67281e,
            hoof = 0x302433;
        const slate = 0x615969,
            basalt = 0x47414d,
            granite = 0x766979;
        const moss = silver ? 0x43c4bb : 0x9db926,
            leaf = silver ? 0xa1f7ee : 0xc4d733;

        return { chestnut, rust, mahogany, hoof, slate, basalt, granite, moss, leaf };
    }
    static #sculptBoarCore({ rig, joint, box }, { chestnut, rust, mahogany }) {
        const back = joint(rig, 0, 2.4, 0);
        const head = joint(back, 0, 0, 1.45);
        const sprout = joint(back, 0, 1.06, -2.13);
        const probes = { body: back };
        back.name = 'body';
        head.name = 'head';
        box(back, mahogany, 0, -0.05, -0.24, 3.47, 2.28, 4.55);
        box(back, chestnut, 0, 0.17, -1.76, 3.26, 2.31, 2.41, -0.09);
        box(back, rust, 0, 0.28, -2.48, 2.56, 1.71, 1.22, -0.15);
        box(back, chestnut, 0, -0.23, -2.86, 1.9, 1.5, 0.67, -0.11);
        box(back, mahogany, 0, -0.83, -2.88, 1.14, 0.82, 0.52);
        box(back, rust, 0, 1.12, -1.66, 1.65, 0.76, 1.52, -0.13);
        box(back, chestnut, 0, 1.04, -2.45, 1.1, 0.51, 1.06, -0.26);
        box(sprout, mahogany, 0, 0.59, 0, 0.16, 0.97, 0.17, -0.11);
        return { back, head, sprout, probes };
    }
    static #sculptBoarSide(box, { back, sprout }, { chestnut, rust, mahogany, moss, leaf }, s) {
        box(
            sprout,
            s === 1 ? moss : leaf,
            s * 0.31,
            1.04,
            -0.04,
            0.67,
            0.29,
            0.38,
            0.08,
            s * 0.25,
            s * 0.45,
        );
        box(back, chestnut, s * 1.45, 0.08, 0.07, 0.83, 1.92, 3.25, 0.06, s * 0.06, -s * 0.13);
        box(back, chestnut, s * 0.73, 0.3, -2.91, 0.93, 1.32, 0.58, -0.38, -s * 0.16, s * 0.23);
        box(back, rust, s * 0.46, 0.79, -2.84, 0.72, 0.81, 0.61, -0.48, -s * 0.16, s * 0.23);
        box(back, chestnut, s * 1.41, 0.52, -2.21, 0.63, 1.28, 1.24, -0.28, -s * 0.16, s * 0.29);
        for (let i = 0; i < 4; i++) {
            box(
                back,
                i % 2 ? chestnut : rust,
                s * (1.98 - i * 0.09),
                0.08 - i * 0.07,
                0.95 - i * 0.99,
                0.65,
                1.49,
                1.14,
                0.4,
                s * 0.1,
                s * 0.21,
            );
            box(
                back,
                mahogany,
                s * (1.92 - i * 0.085),
                -0.43 - i * 0.08,
                0.78 - i * 0.99,
                0.53,
                1.01,
                0.94,
                0.52,
                s * 0.09,
                s * 0.18,
            );
        }
    }
    static #sculptBoarFeet(
        { rig, joint, box },
        { chestnut, rust, mahogany, hoof },
        s,
        legs,
        probes,
    ) {
        for (const front of [true, false]) {
            const leg = joint(rig, s * 1.37, 1.72, front ? 1.32 : -1.92);
            legs.push({ leg, front, side: s });
            const name = (front ? 'arm' : 'leg') + (s < 0 ? 'L' : 'R');
            leg.name = name;
            const foot = joint(leg, s * 0.12, -1.43, 0.22);
            foot.name = name + 'Hoof';
            probes[name] = foot;
            box(leg, chestnut, 0, -0.21, 0, 1.07, 1.23, 1.12, front ? -0.3 : 0.28);
            box(leg, mahogany, s * 0.11, -0.83, 0.03, 0.91, 0.83, 0.91, -0.2);
            box(leg, rust, s * 0.11, -0.93, 0.18, 1.01, 0.48, 1.09, -0.22);
            for (const toe of sides) {
                box(
                    leg,
                    hoof,
                    s * 0.12 + toe * 0.238,
                    -1.43,
                    0.22,
                    0.431,
                    0.54,
                    1.04,
                    -0.08,
                    toe * 0.08,
                );
            }
        }
    }
    static #sculptBoarArmor({ joint, box }, back, { slate, basalt, granite, moss, leaf }) {
        // The orange seam and charcoal undercoat become visible as plates break.
        box(back, basalt, 0, 1.08, 0.24, 3.41, 1.2, 3.14);
        box(back, 0xf0600e, 0, 1.55, 0.23, 1.08, 0.46, 2.98, 0, 0, 0, 1);
        box(back, 0xffcc2b, 0, 1.78, 0.23, 0.47, 0.15, 2.69, 0, 0, 0, 1);
        function plate(x, y, z, w, h, d, tilt, threshold) {
            const rock = joint(back, x, y, z);
            rock.rotation.z = tilt;
            rock.userData.threshold = threshold;
            box(rock, basalt, 0, -0.2 * h, 0, w, 0.68 * h, d);
            box(rock, slate, 0, 0.08 * h, 0, w * 1.05, 0.58 * h, d * 0.98);
            box(rock, granite, 0, 0.36 * h, 0, w * 0.86, 0.29 * h, d * 0.89);
            box(rock, moss, -w * 0.08, 0.51 * h, -d * 0.08, w * 0.78, 0.17, d * 0.92);
            box(rock, leaf, w * 0.16, 0.53 * h, d * 0.28, w * 0.49, 0.18, d * 0.47);
            for (const s of sides) {
                box(
                    rock,
                    s === 1 ? moss : 0x8fa521,
                    w * 0.24 * s,
                    0.38 * h,
                    d * 0.48,
                    w * 0.2,
                    s === 1 ? 0.35 : 0.52,
                    0.2,
                );
            }
        }
        for (const s of sides) {
            plate(s * 1.76, 0.94, 0.43, 1.09, 1.49, 2.12, -s * 0.34, s === 1 ? 0.6 : 0.8);
            plate(s * 0.68, 1.62, -0.29, 1.31, 1.29, 1.99, -s * 0.08, s === 1 ? 0.2 : 0.4);
            plate(s * 0.67, 1.28, 1.23, 1.18, 1.24, 1.27, -s * 0.19, 0);
        }
    }
    static #sculptBoarFace({ joint, box }, { head, probes }, { chestnut, mahogany, rust }, silver) {
        // Angle the two dots and flat mouth towards the overhead camera.
        box(head, mahogany, 0, -0.07, 0.57, 2.78, 2.4, 1.52);
        box(head, chestnut, 0, 0.12, 0.8, 2.18, 2.01, 1.5);
        const face = joint(head, 0, 0, 1.64);
        face.rotation.x = -0.26;
        probes.head = face; // Measure the visible nod and sweep, not the stationary neck pivot.
        const fur = silver ? 0xa7bbd2 : 0xd88856;
        const muzzle = silver ? 0xc3cfdb : 0xe7a16d;
        const ink = 0x211925;
        box(face, fur, 0, -0.08, -0.1, 2.49, 1.42, 0.48);
        box(face, muzzle, 0, -0.49, 0.15, 1.27, 0.77, 0.32);
        box(face, 0xd87f73, 0, -0.28, 0.32, 0.76, 0.34, 0.17);
        box(face, ink, 0, -0.62, 0.34, 0.64, 0.22, 0.08);
        for (const s of sides) {
            box(face, ink, s * 0.8, 0.02, 0.17, 0.26, 0.26, 0.09);
            box(face, 0xb65f56, s * 0.16, -0.28, 0.41, 0.088, 0.13, 0.03);
            box(head, mahogany, s * 1.24, 0.76, 0.63, 0.69, 0.91, 0.43, -0.28, s * 0.3, -s * 0.68);
            box(head, rust, s * 1.34, 0.9, 0.76, 0.47, 0.56, 0.39, -0.28, s * 0.3, -s * 0.68);
            box(head, rust, s * 0.55, 0.91, 0.84, 0.36, 0.76, 1.22, -0.49, 0, -s * 0.27);
            box(head, chestnut, s * 1.18, -0.33, 0.81, 0.61, 0.97, 0.85, 0.07, s * 0.23, s * 0.4);
            // Overlapping ivory segments bend outward before curling up and back.
            box(head, 0xe9bd85, s * 0.97, -0.74, 1.64, 0.88, 0.52, 0.57, 0, -s * 0.25, -s * 0.25);
            box(head, 0xffdfa6, s * 1.42, -0.56, 1.81, 0.54, 0.87, 0.57, 0, 0, -s * 0.69);
            box(head, 0xffedc7, s * 1.64, -0.09, 1.78, 0.46, 0.72, 0.53, -0.14);
            box(head, 0xfff4da, s * 1.62, 0.36, 1.61, 0.36, 0.42, 0.44, -0.48, 0, s * 0.26);
        }
        box(head, mahogany, 0, 0.77, 1.24, 1.08, 0.92, 0.94, 0.68);
        box(head, 0xe95d08, 0, 0.94, 1.62, 0.83, 0.79, 0.84, 0.71, 0, 0, 0.7);
        box(head, 0xff9008, 0, 1.32, 1.99, 0.65, 0.8, 0.65, 0.66, 0, 0, 0.9);
        box(head, 0xffcc18, 0, 1.73, 2.27, 0.45, 0.68, 0.46, 0.49, 0, 0, 1);
        box(head, 0xffeb66, 0, 2.06, 2.43, 0.24, 0.32, 0.29, 0.33, 0, 0, 1);
    }
    #moveSlam(pose, t, windupMs, activeMs) {
        const { wind, active, settle } = pose;
        // Begin the drop late in windup, not on the first active tick.
        const lead = windupMs * 0.45;
        const strike = lead + activeMs * 0.38;
        const drop = wind
            ? BoarRig.#smooth((lead - (1 - t) * windupMs) / strike)
            : active
              ? BoarRig.#smooth((lead + t * activeMs) / strike)
              : 0;
        const rise =
            (wind ? BoarRig.#smooth((t * windupMs) / (windupMs - lead)) : active ? 1 : 0) *
            (1 - drop);
        const impact = drop + settle;
        pose.lift = 0.85 * rise;
        pose.pitch = -0.38 * rise + 0.16 * impact;
        pose.nod = -0.36 * rise + 0.34 * impact;
        pose.crouch = 0.16 * impact;
    }
    #moveSweep(pose, t) {
        const { ready, active, settle } = pose;
        const turn = active ? BoarRig.#smooth(t * 2) : 0;
        const windBack = ready + (active ? 1 - turn : 0);
        const follow = turn + settle;
        const yaw = -0.6 * windBack + 0.55 * follow;
        pose.yaw = yaw;
        pose.roll = -0.2 * yaw;
        pose.nod = 0.26 * windBack - 0.16 * follow;
        pose.run = active ? 0.5 * Math.sin(Math.PI * t) ** 2 : 0;
    }
    #moveBolt(pose, t, activeMs) {
        const { ready, active, settle } = pose;
        const toss = active ? BoarRig.#smooth((t * activeMs) / Math.min(190, activeMs * 0.48)) : 0;
        const dip = ready + (active ? 1 - toss : 0);
        pose.nod = 0.46 * dip - 0.45 * (toss + settle);
        pose.pitch = 0.11 * dip - 0.14 * (toss + settle);
        pose.crouch = 0.12 * dip;
    }
    #moveBoarAttack(pose, kind, t, windupMs, activeMs, triumph) {
        const { active, ready, settle } = pose;
        pose.pitch = pose.nod = pose.yaw = pose.crouch = pose.run = pose.lift = pose.roll = 0;
        if (kind === 'LEAP') {
            pose.run = active ? Math.sin(Math.PI * t) ** 2 : 0;
            const charge = ready + (active ? 1 : settle);
            pose.pitch = 0.08 * charge;
            pose.nod = 0.56 * charge;
            pose.crouch = 0.1 * charge;
        } else if (kind === 'SLAM') {
            if (!triumph) this.#moveSlam(pose, t, windupMs, activeMs);
            else {
                pose.lift = 0.85 * ready;
                pose.pitch = -0.38 * ready;
                pose.nod = -0.36 * ready;
            }
        } else if (kind === 'SWEEP' || kind === 'SPIN') this.#moveSweep(pose, t);
        else if (kind === 'BOLT') this.#moveBolt(pose, t, activeMs);
    }
    #poseBoarHoof({ leg, front, side }, { run, gallop, trot, lift, folded }) {
        const step = (front ? 1 : -1) * (run * Math.sin(gallop + side * 0.56) + trot * side);
        leg.rotation.x = step * 0.59 - (front ? lift * 0.86 : 0) + folded * (front ? -0.74 : 0.74);
        // Project the lowest corner of the tilted split hoof onto the floor.
        const angle = leg.rotation.x;
        const contact =
            1.43 * Math.cos(angle) +
            0.22 * Math.sin(angle) +
            0.27 * Math.cos(angle - 0.08) +
            toeDepth * Math.abs(Math.sin(angle - 0.08));
        leg.position.y = contact + Math.max(0, step) * 0.24 + (front ? lift : 0);
    }
    #poseBoarBody({ back, head, sprout, legs }, pose) {
        const { seconds, stride, deadAmount, downAmount, phase2Amount } = pose;
        const { active, ready, settle } = pose;
        const living = 1 - deadAmount;
        const stagger = downAmount * living;
        const standing = living - stagger;
        const folded = 1 - standing;
        // Keep the breathing cycle continuous through phase change.
        const cycle = seconds * 2.7;
        const breath = living * Math.sin(cycle) * (1 + 0.15 * phase2Amount);
        let { pitch, nod, roll, crouch, lift, run } = pose;
        const { yaw } = pose;
        pitch = pitch * standing + 0.06 * folded;
        nod = nod * standing + 0.1 * stagger - 0.14 * deadAmount;
        roll = roll * standing + 0.08 * stagger + 0.18 * deadAmount;
        crouch = crouch * standing + 0.67 * stagger + 0.94 * deadAmount;
        lift *= standing;
        run *= standing;
        const gallop = seconds * 18;
        const trot = stride * 0.52 * standing * (active ? 0 : 1 - ready - settle);
        back.position.y =
            2.4 + breath * 0.045 - crouch + lift * 0.58 + run * Math.abs(Math.sin(gallop)) * 0.19;
        back.rotation.set(pitch, 0, roll);
        head.rotation.set(nod + 0.033 * breath, yaw * standing, 0);
        sprout.rotation.z = 1.45 * deadAmount + living * 0.16 * Math.sin(cycle + 0.6) + run * 0.41;
        pose.run = run;
        pose.gallop = gallop;
        pose.trot = trot;
        pose.lift = lift;
        pose.folded = folded;
        pose.living = living;
        pose.stagger = stagger;
        pose.standing = standing;
        for (const leg of legs) this.#poseBoarHoof(leg, pose);
    }
    static createBoar(THREE, silver = false) {
        const voxels = createVoxelRig(THREE);
        voxels.rig.position.z = -0.4;
        const palette = BoarRig.#boarPalette(silver);
        const nodes = BoarRig.#sculptBoarCore(voxels, palette);
        const legs = [];
        for (const s of sides) {
            BoarRig.#sculptBoarSide(voxels.box, nodes, palette, s);
            BoarRig.#sculptBoarFeet(voxels, palette, s, legs, nodes.probes);
        }
        BoarRig.#sculptBoarArmor(voxels, nodes.back, palette);
        BoarRig.#sculptBoarFace(voxels, nodes, palette, silver);
        nodes.legs = legs;
        const { material, submit } = voxels.build();
        return new BoarRig(
            { root: voxels.root, probes: nodes.probes },
            { nodes, material, submit },
        );
    }
    animate({
        seconds = 0,
        kind,
        phase,
        t = 0,
        down,
        dead,
        flash = 0,
        armor = 1,
        phase2,
        stride = 0,
        downAmount = down ? 1 : 0,
        deadAmount = dead ? 1 : 0,
        phase2Amount = phase2 ? 1 : 0,
        windupMs = 310,
        activeMs = kind === 'SLAM' ? 90 : 450,
        triumph = false,
    } = {}) {
        const pose = this.#pose;
        const { nodes, material, submit } = this.#resources;
        pose.wind = phase === 'WINDUP';
        pose.active = phase === 'ACTIVE';
        pose.ready = pose.wind ? BoarRig.#smooth(t) : 0;
        pose.settle = phase === 'RECOVER' ? 1 - BoarRig.#smooth(t) : 0;
        this.#moveBoarAttack(pose, kind, t, windupMs, activeMs, triumph);
        pose.seconds = seconds;
        pose.stride = stride;
        pose.deadAmount = deadAmount;
        pose.downAmount = downAmount;
        pose.phase2Amount = phase2Amount;
        this.#poseBoarBody(nodes, pose);
        material.emissive.setRGB(flash * 0.95, flash * 0.7, flash * 0.48);
        const heat = pose.ready + (pose.active ? 1 - BoarRig.#smooth(t) : 0);
        submit(
            armor,
            pose.living * (0.45 + phase2Amount * 0.45) +
                1.4 * heat * pose.standing +
                0.75 * pose.stagger,
        );
    }
}

// Adapter for existing dynamic-load and bound animation callback contracts.

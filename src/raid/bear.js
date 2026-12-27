import { createVoxelRig } from './voxel-rig.js';

const stone = 0x746975,
    shade = 0x493f50,
    granite = 0x998a89;
const charcoal = 0x282034,
    cream = 0xffdea1,
    honey = 0xffa11f;
const moss = 0x7baa26,
    lime = 0xc3df43,
    pine = 0x407234;

// The raid owns yaw and jump height. These poses are local, facing +Z.
export class BearRig {
    #resources;
    #pose = {};
    constructor(view, resources) {
        this.root = view.root;
        this.probes = view.probes;
        this.#resources = resources;
        this.animate = this.animate.bind(this);
        this.animate();
    }
    static #ease(t) {
        const u = Math.max(0, Math.min(1, t));
        return u * u * (3 - 2 * u);
    }
    // Ramp the velocity at each end, then travel at a steady speed. A cubic
    // ease on the fastest slams would concentrate too much motion in one tick.
    static #swing(t) {
        const u = Math.max(0, Math.min(1, t));
        const edge = 0.17;
        if (u < edge) return (u * u) / (2 * edge * (1 - edge));
        if (u > 1 - edge) return 1 - (1 - u) ** 2 / (2 * edge * (1 - edge));
        return (u - edge / 2) / (1 - edge);
    }
    static #sculptBearBody({ rig, joint, box }) {
        const body = joint(rig, 0, 3.15, -0.25);
        const head = joint(body, 0, 1.67, 0.98);
        body.name = 'body';
        head.name = 'head';
        // Broad, low pear-shaped belly. Honey-coloured crystal seated under two stone plates.
        box(body, shade, 0, -0.27, -0.22, 4.42, 3.32, 3.48);
        box(body, stone, 0, 0.42, -0.25, 4.84, 2.56, 3.7);
        box(body, granite, 0, 0.22, -0.45, 3.8, 3.6, 3.15);
        box(body, cream, 0, -0.47, 1.48, 2.92, 2.05, 0.52);
        box(body, shade, 0, -0.32, 1.78, 1.49, 1.49, 0.26, 0, 0, Math.PI / 4);
        box(body, 0xe1690a, 0, -0.32, 1.94, 1.21, 1.21, 0.3, 0, 0, Math.PI / 4, 0.5);
        box(body, honey, 0, -0.29, 2.1, 0.84, 0.84, 0.23, 0, 0, Math.PI / 4, 1);
        const back = joint(body, 0, 0.57, -1.9);
        back.userData.threshold = 0;
        box(back, pine, 0, 0, 0, 3.46, 2.75, 1.42);
        box(back, moss, 0, 1.35, 0, 3.35, 0.75, 1.68);
        // Stepped cheek silhouette and projecting muzzle remain distinct from above.
        box(head, shade, 0, 0, -0.08, 4.34, 2.59, 2.91);
        box(head, granite, 0, 0.18, 0.16, 4.95, 2.58, 2.73);
        box(head, granite, 0, 1.15, 0.19, 3.94, 1.02, 2.52);
        box(head, cream, 0, -0.34, 1.57, 1.88, 1.07, 0.46);
        box(head, charcoal, 0, -0.36, 1.82, 0.84, 0.2, 0.08);
        return { body, head };
    }
    static #sculptBearLimbs({ rig, joint, box }, { body, head }, probes) {
        const limbs = [];
        for (const s of [-1, 1]) {
            const ear = joint(head, s * 1.98, 1.58, -0.2);
            box(ear, shade, 0, 0, 0, 1.52, 1.24, 1.15);
            box(ear, shade, 0, 0, 0, 1.13, 1.65, 1.1);
            box(ear, 0xdf8b3b, 0, 0, 0.58, 0.86, 0.85, 0.23);
            box(head, charcoal, s * 1.32, 0.24, 1.56, 0.37, 0.39, 0.13);
            const leg = joint(rig, s * 1.39, 0.85, 0);
            leg.name = s === -1 ? 'legL' : 'legR';
            probes[leg.name] = joint(leg, 0, -0.84, 0.42);
            box(leg, shade, 0, 0.28, -0.32, 1.86, 1.95, 1.95);
            box(leg, stone, 0, -0.21, 0.42, 2.08, 1.27, 2.76);
            for (const x of [-0.58, 0, 0.58]) box(leg, cream, x, -0.49, 1.85, 0.38, 0.47, 0.55);
            const arm = joint(body, s * 2.42, 0.76, 0);
            arm.name = s === -1 ? 'armL' : 'armR';
            probes[arm.name] = joint(arm, 0, -2.72, 1.16);
            box(arm, shade, 0, -1.08, 0, 1.7, 2.89, 1.92);
            box(arm, stone, 0, -1.98, 0, 2.34, 1.99, 2.51);
            box(arm, granite, 0, -1.63, 0.18, 2.51, 0.88, 2.21);
            for (const x of [-0.74, 0, 0.74])
                box(arm, cream, x, -2.72, 1.16, 0.51, 0.78, 0.7, -0.25);
            box(arm, pine, 0, -1.22, 0, 2.53, 0.7, 2.5);
            box(arm, moss, 0, -1.01, 0.02, 2.62, 0.54, 2.64);
            box(arm, lime, s * 0.54, -0.83, 0.35, 1.31, 0.48, 1.59);
            const plate = joint(body, s * 0.94, -0.43, 1.94);
            plate.userData.threshold = s === -1 ? 0.8 : 0.6;
            box(plate, stone, 0, 0, 0, 1.8, 1.88, 0.78);
            box(plate, granite, 0, 0.64, 0.26, 1.78, 0.43, 0.6);
            // The shoulder shell sits on the torso. Let the paw swing under it
            // rather than carrying the moss cap through the chest on high lifts.
            const shoulder = joint(body, s * 2.63, 0.76, 0);
            shoulder.name = s === -1 ? 'shoulderL' : 'shoulderR';
            shoulder.userData.threshold = s === -1 ? 0.4 : 0.2;
            box(shoulder, granite, 0, 0, 0, 2.27, 1.62, 2.41);
            box(shoulder, pine, 0, 0.64, 0, 2.36, 0.65, 2.58);
            box(shoulder, moss, 0, 0.99, 0, 2.42, 0.49, 2.46);
            box(shoulder, lime, s * 0.4, 1.25, -0.35, 1.42, 0.35, 1.56);
            box(shoulder, moss, s * 0.61, 0.39, 1.19, 0.58, 1.12, 0.35);
            limbs.push({ arm, leg, ear, shoulder, s });
        }
        return limbs;
    }
    static #sculptBearCrown({ joint, box }, head) {
        box(head, pine, 0, 1.59, 0, 3.01, 0.44, 2.63);
        box(head, moss, 0, 1.86, 0, 2.74, 0.46, 2.51);
        box(head, lime, -0.39, 2.11, 0, 1.54, 0.33, 1.76);
        const flower = joint(head, 0, 2.05, 0.2);
        box(flower, pine, 0, 0.43, 0, 0.17, 0.89, 0.17);
        box(flower, lime, 0.46, 0.38, 0, 0.93, 0.26, 0.43, 0, 0, 0.5);
        const bloom = joint(flower, 0, 1, 0);
        bloom.rotation.x = -0.66;
        for (const s of [-1, 1]) {
            box(bloom, 0xfff6dc, s * 0.48, 0, 0, 0.53, 0.5, 0.29);
            box(bloom, 0xfff6dc, 0, s * 0.48, 0, 0.5, 0.53, 0.29);
        }
        box(bloom, honey, 0, 0, 0.15, 0.61, 0.61, 0.28, 0, 0, 0, 0.4);

        return flower;
    }
    static #strikeImpact(slam, toss, recover, ready, stroke) {
        if (!slam && !toss) return 0;
        return recover ? ready : stroke;
    }
    #attackBlend(t, pose) {
        const { wind, active, recover, ready, slam, toss, triumph, windupMs, activeMs } = pose;
        // Reach the 38% contact point without concentrating the downswing in the shortest active tick.
        const riseEnd = 0.54;
        const lead = (1 - riseEnd) * windupMs;
        const elapsed = wind ? (t - riseEnd) * windupMs : lead + (active ? t : 1) * activeMs;
        let stroke = 0,
            lift = 0;
        if (slam) {
            stroke = BearRig.#swing(elapsed / (lead + 0.38 * activeMs));
            lift = (wind ? BearRig.#swing(t / riseEnd) : 1) * (1 - stroke);
        } else {
            if (toss && active) stroke = BearRig.#ease(t / 0.42);
            if (toss || triumph) lift = ready * (recover ? 0 : 1 - stroke);
        }
        pose.lift = lift;
        pose.impact = BearRig.#strikeImpact(slam, toss, recover, ready, stroke);
    }
    #phaseBlend(pose, phase, t) {
        pose.wind = phase === 'WINDUP';
        pose.active = phase === 'ACTIVE';
        pose.recover = phase === 'RECOVER';
        pose.ready = pose.wind
            ? BearRig.#ease(t)
            : pose.active
              ? 1
              : pose.recover
                ? 1 - BearRig.#ease(t)
                : 0;
    }
    #poseBearBody(
        { body, head, flower },
        { slam, impact, breath, crouch, slump, toss, lift, deadAmount, seconds },
    ) {
        const contact = slam ? impact : 0;
        body.position.z = -0.25 + 0.78 * contact;
        body.position.y =
            3.15 + breath * 0.07 * (1 - contact) - 0.59 * crouch - 1.31 * slump - 0.25 * contact;
        body.rotation.x =
            0.07 +
            0.48 * slump +
            (slam ? 0.37 * impact - 0.14 * lift : toss ? -0.2 * lift + 0.15 * impact : 0);
        head.rotation.x = -0.28 + 0.05 * breath + 0.32 * slump - 0.18 * crouch;
        head.rotation.z = 0.31 * deadAmount + 0.028 * breath * (1 - deadAmount);
        flower.rotation.z = Math.sin(seconds * 4) * 0.19 + slump * 0.94;
    }
    #poseBearArm(
        arm,
        shoulder,
        s,
        { walk, slump, toss, slam, triumph, lift, impact, airborne, sweep, ready, crouch },
    ) {
        const throwing = toss && s === -1;
        const raised = slam || triumph || throwing;
        const reach = raised
            ? (throwing ? 1.98 : 1.62) * lift + (throwing ? 1.08 : 0.35) * impact
            : 0;
        arm.rotation.x = -0.26 + walk * s * 0.22 - reach - 1.31 * airborne;
        arm.rotation.z =
            s *
            (0.32 +
                (sweep ? ready * 1.25 : 0) +
                0.43 * slump +
                0.37 * crouch +
                (raised ? 0.12 * lift : 0) -
                (slam ? 0.17 * impact : 0));
        arm.position.z = slam ? impact * 0.66 : 0;
        arm.position.y = 0.76 + (raised ? lift * 0.14 : 0) + slump * 0.66 + crouch * 0.25;
        shoulder.position.y = arm.position.y;
        shoulder.position.z = arm.position.z * 0.62;
        shoulder.rotation.x = 0.13 * (arm.rotation.x + 0.26);
        shoulder.rotation.z = 0.28 * (arm.rotation.z - s * 0.32);
    }
    #poseBearLegs(limbs, pose) {
        const { walk, breath, slump } = pose;
        for (const { arm, leg, ear, shoulder, s } of limbs) {
            leg.position.z = 0.43 * walk * s;
            leg.position.y = 0.85 + Math.max(0, walk * s) * 0.31;
            ear.rotation.z = s * (0.11 + 0.09 * breath + slump * 0.55);
            this.#poseBearArm(arm, shoulder, s, pose);
        }
    }
    static createBear(THREE) {
        const rig = createVoxelRig(THREE);
        const { body, head } = BearRig.#sculptBearBody(rig);
        const probes = { body, head };
        const limbs = BearRig.#sculptBearLimbs(rig, probes, probes);
        const flower = BearRig.#sculptBearCrown(rig, head);
        const nodes = { body, head, flower };
        const { material, submit } = rig.build();
        return new BearRig({ root: rig.root, probes }, { nodes, limbs, material, submit });
    }
    animate({
        seconds = 0,
        kind,
        phase,
        t = 0,
        down = false,
        dead = false,
        flash = 0,
        armor = 1,
        phase2 = false,
        stride = 0,
        triumph = false,
        windupMs = 310,
        activeMs = 90,
        downAmount = down ? 1 : 0,
        deadAmount = dead ? 1 : 0,
        phase2Amount = phase2 ? 1 : 0,
    } = {}) {
        const pose = this.#pose;
        const { nodes, limbs, material, submit } = this.#resources;
        this.#phaseBlend(pose, phase, t);
        const { ready, active } = pose;
        const breath = Math.sin(seconds * 3.1) * (1 + 0.15 * phase2Amount);
        const sweep = kind === 'SWEEP' || kind === 'SPIN';
        const slam = kind === 'SLAM' && !triumph;
        const toss = kind === 'BOLT';
        const leap = kind === 'LEAP';
        pose.slam = slam;
        pose.toss = toss;
        pose.triumph = triumph;
        pose.windupMs = windupMs;
        pose.activeMs = activeMs;
        this.#attackBlend(t, pose);
        const airborne = leap && active ? Math.sin(Math.PI * t) ** 2 : 0;
        const crouch = leap ? ready * (1 - airborne) : 0;
        const walk = stride * (1 - ready) * (1 - Math.max(deadAmount, downAmount));
        const slump = deadAmount + (1 - deadAmount) * 0.68 * downAmount;
        pose.walk = walk;
        pose.breath = breath;
        pose.slump = slump;
        pose.airborne = airborne;
        pose.crouch = crouch;
        pose.sweep = sweep;
        pose.deadAmount = deadAmount;
        pose.seconds = seconds;
        this.#poseBearBody(nodes, pose);
        this.#poseBearLegs(limbs, pose);
        material.emissive.setRGB(flash * 0.95, flash * 0.74, flash * 0.43);
        submit(armor, (1 - deadAmount) * (0.6 + ready * 1.4 + phase2Amount * 0.8));
    }
}

// Adapter for existing dynamic-load and bound animation callback contracts.

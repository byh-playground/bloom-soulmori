// All vertices are authored in the local coordinates of one rigid joint. The
// bind pose has coincident origins, so the entire dragon needs one draw per pass.
const blue = 0x264ea3,
    cobalt = 0x355fd0,
    navy = 0x173675,
    deep = 0x122852;
const gold = 0xffbb25,
    sun = 0xffdf51,
    amber = 0xdb7913;
const white = 0xfff1d9,
    frost = 0xfaffff,
    cream = 0xe4cbba;

class WyvernMeshBuilder {
    #data;
    constructor(THREE) {
        this.#data = {
            THREE,
            positions: [],
            colors: [],
            joints: [],
            weights: [],
            bones: [],
            anchors: [],
            color: new THREE.Color(),
        };
        this.joint = this.joint.bind(this);
        this.box = this.box.bind(this);
        this.beam = this.beam.bind(this);
        this.triangle = this.triangle.bind(this);
    }
    static #bindWyvern(THREE, hips, { positions, colors, joints, weights, bones, anchors }) {
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
        geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
        geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(joints, 4));
        geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(weights, 4));
        geometry.computeVertexNormals();
        const material = new THREE.MeshStandardMaterial({
            vertexColors: true,
            roughness: 0.78,
            metalness: 0.05,
            side: THREE.DoubleSide,
        });
        const root = new THREE.SkinnedMesh(geometry, material);
        root.name = 'Storm Wyvern';
        root.add(hips);
        root.bind(new THREE.Skeleton(bones));
        geometry.addEventListener('dispose', () => root.skeleton.dispose());
        bones.forEach((bone, i) => bone.position.fromArray(anchors[i]));
        root.castShadow = root.receiveShadow = true;
        root.frustumCulled = false;

        return { root, material };
    }
    joint(parent, x, y, z) {
        const { THREE, anchors, bones } = this.#data;
        const bone = new THREE.Bone();
        if (parent) parent.add(bone);
        anchors.push([x, y, z]);
        bones.push(bone);
        return bone;
    }

    triangle(bone, paint, a, b, c) {
        const { color, bones, positions, colors, joints, weights } = this.#data;
        color.setHex(paint);
        const index = bones.indexOf(bone);
        for (const p of [a, b, c]) {
            positions.push(...p);
            colors.push(color.r, color.g, color.b);
            joints.push(index, 0, 0, 0);
            weights.push(1, 0, 0, 0);
        }
    }

    // Tapered squared beams, including the horns, wing spars and claws.
    beam(bone, paint, start, end, width, depth, tip = 1) {
        const { THREE } = this.#data;
        const triangle = this.triangle.bind(this);
        const a = new THREE.Vector3(...start),
            b = new THREE.Vector3(...end);
        const axis = b.clone().sub(a).normalize();
        const side = new THREE.Vector3()
            .crossVectors(
                axis,
                Math.abs(axis.z) > 0.95 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(0, 0, 1),
            )
            .normalize();
        const other = new THREE.Vector3().crossVectors(axis, side);
        const face = (origin, scale) =>
            [
                [-1, -1],
                [1, -1],
                [1, 1],
                [-1, 1],
            ].map(([x, y]) =>
                origin
                    .clone()
                    .addScaledVector(side, (x * width * scale) / 2)
                    .addScaledVector(other, (y * depth * scale) / 2)
                    .toArray(),
            );
        const top = face(b, tip),
            bottom = face(a, 1);
        function quad(a, b, c, d) {
            triangle(bone, paint, a, b, c);
            triangle(bone, paint, a, c, d);
        }
        quad(...top);
        quad(bottom[3], bottom[2], bottom[1], bottom[0]);
        for (let i = 0; i < 4; i++) {
            const j = (i + 1) % 4;
            quad(bottom[i], bottom[j], top[j], top[i]);
        }
    }
    box(bone, paint, x, y, z, w, h, d, tip = 1) {
        this.beam(bone, paint, [x, y - h / 2, z], [x, y + h / 2, z], w, d, tip);
    }

    build(hips) {
        return WyvernMeshBuilder.#bindWyvern(this.#data.THREE, hips, this.#data);
    }
}

export class WyvernRig {
    #resources;
    #pose = {};
    static #ease(t) {
        const u = Math.max(0, Math.min(1, t));
        return u * u * (3 - 2 * u);
    }
    constructor(view, resources) {
        this.root = view.root;
        this.probes = view.probes;
        this.#resources = resources;
        this.animate = this.animate.bind(this);
        this.animate();
    }

    static #sculptWyvern({ joint, box, beam }) {
        const hips = joint(null, 0, 1.68, 0);
        const chest = joint(hips, 0, 0.44, 0);
        const head = joint(chest, 0, 2.16, 0.93);
        const tail = joint(hips, 0, -0.03, -0.65);
        const tip = joint(tail, 0.96, -0.34, -1.88);
        const limbs = [];
        const plates = [];

        box(hips, navy, 0, 0.18, -0.1, 1.68, 1.04, 1.48, 1.13);
        box(chest, blue, 0, 0.52, 0, 1.68, 1.82, 1.35, 1.37);
        box(chest, cobalt, 0, 1.13, -0.1, 2.1, 0.7, 1.49, 0.87);
        beam(chest, blue, [0, 1.2, 0.13], [0, 2.28, 1], 1.1, 0.96, 0.82);
        // Armored belly segments reveal the turquoise storm core as they break.
        for (let i = 0; i < 5; i++) {
            const y = -0.3 + i * 0.36,
                z = 0.66 + i * 0.038,
                width = 0.63 + i * 0.1;
            const plate = joint(chest, 0, y, z);
            plates.push(plate);
            box(chest, 0x40ecff, 0, y, z - 0.09, width * 0.9, 0.37, 0.24, 1.08);
            box(plate, i % 2 === 0 ? gold : 0xf8a21b, 0, 0, 0, width, 0.35, 0.31, 1.1);
        }
        // Billowing collar. The darker inset and raised square curl survive pixel scaling.
        for (let i = 0; i < 12; i++) {
            const angle = (i * Math.PI) / 6;
            const x = 1.23 * Math.sin(angle),
                z = Math.cos(angle);
            const y = 1.48 - 0.29 * z + (i % 2) * 0.09;
            box(chest, i % 2 ? white : cream, x, y, z + 0.1, 0.75, 0.67, 0.75, 0.88);
            box(chest, white, x, y + 0.28, z + 0.1, 0.55, 0.29, 0.56, 0.8);
            if (i === 1 || i === 11 || i === 6) {
                const front = z > 0 ? 1 : -1;
                box(chest, cream, x, y + 0.08, z + 0.49 * front, 0.36, 0.35, 0.08);
                box(chest, frost, x + 0.065, y + 0.02, z + 0.54 * front, 0.2, 0.24, 0.07);
            }
        }
        // Keep all three facial marks on one plane for the orthographic camera.
        box(head, cobalt, 0, 0.17, 0.05, 2.02, 1.27, 1.48, 0.98);
        box(head, cobalt, 0, 0.86, 0.01, 1.81, 0.32, 1.27, 0.82);
        box(head, blue, 0, -0.37, 0.08, 1.58, 0.47, 1.26, 1.21);
        box(head, 0xa4dafa, 0, 0.11, 0.806, 1.76, 1.03, 0.22);
        box(head, deep, 0, -0.16, 0.94, 0.46, 0.22, 0.075);

        beam(tail, navy, [0, 0, 0], [0.18, -0.44, -1.1], 1.02, 0.89, 0.8);
        beam(tail, blue, [0.13, -0.43, -1], [1, -0.34, -1.92], 0.85, 0.75, 0.8);
        beam(tip, cobalt, [0, 0, 0], [1.2, 0.39, -0.67], 0.65, 0.63, 0.81);
        beam(tip, blue, [1.1, 0.35, -0.59], [1.18, 0.7, -1.19], 0.56, 0.5, 0.92);
        beam(tip, gold, [1.15, 0.69, -1.12], [2.27, 1.18, -1.42], 0.49, 0.51, 0.88);
        beam(tip, amber, [2.13, 1.18, -1.42], [1.78, 1.41, -2], 0.39, 0.47);
        beam(tip, sun, [1.75, 1.39, -1.95], [3.26, 1.9, -2.12], 0.43, 0.46, 0.03);

        return { hips, chest, head, tail, tip, limbs, plates };
    }
    static #sculptHorn({ box, beam }, head, s) {
        // Face and branching lightning horns.
        box(head, deep, 0.54 * s, 0.19, 0.925, 0.21, 0.21, 0.046);
        beam(head, blue, [0.7 * s, 0.36, -0.28], [1.34 * s, 0.65, -0.57], 0.49, 0.49, 0.48);
        beam(head, gold, [0.53 * s, 0.88, 0.15], [0.91 * s, 1.12, 0.02], 0.31, 0.35, 0.9);
        beam(head, amber, [0.89 * s, 1.06, 0.02], [0.86 * s, 1.35, -0.09], 0.25, 0.27);
        beam(head, sun, [0.85 * s, 1.31, -0.08], [1.28 * s, 1.63, -0.39], 0.27, 0.29, 0.24);
    }
    static #sculptClaws({ joint, beam, box }, { chest, hips, limbs }, s) {
        const arm = joint(chest, s * 1.06, 1.04, 0.25);
        const hand = joint(arm, s * 0.68, -0.65, 0.35);
        const leg = joint(hips, s * 0.68, 0.12, 0);
        const foot = joint(leg, s * 0.69, -1.43, -0.1);
        const wing = joint(chest, s * 0.84, 1.21, -0.52);
        limbs.push({ s, arm, hand, leg, foot, wing });
        beam(arm, blue, [0, 0, 0], [0.72 * s, -0.72, 0.36], 0.64, 0.64, 0.8);
        beam(hand, cobalt, [0, 0, 0], [0.21 * s, -0.01, 0.84], 0.48, 0.48, 1.32);
        box(hand, blue, 0.24 * s, 0.01, 0.89, 0.7, 0.57, 0.56);
        for (const i of [-1, 0, 1]) {
            const x = 0.24 * s + i * 0.25;
            beam(
                hand,
                white,
                [x, 0.14, 1.1],
                [x + i * 0.07, -0.16, 1.56 - Math.abs(i) * 0.13],
                0.2,
                0.23,
                0.14,
            );
        }
        beam(leg, blue, [0, 0, 0], [0.6 * s, -0.64, 0.48], 1.08, 1.06, 0.87);
        beam(leg, navy, [0.56 * s, -0.54, 0.43], [0.7 * s, -1.46, -0.15], 0.63, 0.67, 0.92);
        box(foot, blue, 0, -0.12, 0.2, 0.96, 0.5, 1.17, 0.89);
        for (const i of [-1, 1])
            beam(foot, white, [0.25 * i, -0.14, 0.62], [0.29 * i, -0.23, 1.13], 0.35, 0.37, 0.68);
        return wing;
    }
    static #sculptWing({ triangle, beam }, wing, s) {
        // Folded sail between the carpal joint and the trailing edge.
        const p = (x, y, z) => [s * x, y, z];
        const shoulder = p(0, 0, 0),
            knuckle = p(1.45, 1.32, -0.35),
            peak = p(1.68, 2.72, -0.49);
        const ridge = p(3.26, 2.01, -0.4),
            rim = p(4.24, 1.06, -0.22);
        const edge = [
            peak,
            ridge,
            rim,
            p(4.73, 0.05, 0),
            p(4.14, 0.19, -0.63),
            p(3.69, 0.05, -0.87),
            p(3.32, -1.07, -1.11),
            p(2.46, -0.44, -1.13),
            p(1.69, -0.53, -1.01),
            p(1.22, -1.13, -1.08),
            p(0.1, -0.51, -0.27),
            shoulder,
        ];
        const shades = [
            0x1296b4, 0x13bad0, 0x2dd7df, 0x32d4df, 0x25bfd3, 0x16aec8, 0x28d6df, 0x19bfd2,
            0x119eb7, 0x168caf, 0x155d96,
        ];
        for (let i = 0; i < edge.length - 1; i++) {
            triangle(wing, shades[i], knuckle, edge[i], edge[i + 1]);
        }
        beam(wing, blue, shoulder, knuckle, 0.49, 0.57, 0.83);
        beam(wing, blue, knuckle, peak, 0.42, 0.5, 0.88);
        beam(wing, cobalt, peak, ridge, 0.42, 0.5, 0.88);
        beam(wing, blue, ridge, rim, 0.37, 0.41, 0.84);
        beam(wing, gold, rim, edge[3], 0.38, 0.44, 0.04);
        beam(wing, sun, p(1.23, 2.54, -0.51), peak, 0.49, 0.55, 0.94);
        beam(wing, gold, peak, p(2.32, 2.47, -0.48), 0.45, 0.54, 0.76);
        for (const i of [6, 9]) {
            beam(wing, navy, knuckle, edge[i], 0.21, 0.24, 0.4);
            const [x, y, z] = edge[i];
            beam(
                wing,
                gold,
                [x - 0.08 * s, y + 0.16, z],
                [x + 0.08 * s, y - 0.18, z],
                0.18,
                0.23,
                0.04,
            );
        }
    }
    #wyvernStrike(ease, pose, u, windupMs, activeMs, triumph) {
        const { awake, wind, active, recover, kind } = pose;
        // A single short ACTIVE tick cannot carry the full claw arc. Start its
        // downswing during anticipation and meet the existing 38% hit instant.
        const clawAttack = kind === 'SLAM' && !triumph;
        const elapsed = wind ? u * windupMs : active ? windupMs + u * activeMs : 0;
        const strokeMs = (windupMs + 0.38 * activeMs) / 2;
        const follow = clawAttack
            ? ease((elapsed - strokeMs) / strokeMs)
            : active
              ? ease(u / 0.55)
              : 0;
        const lifted = clawAttack ? ease(elapsed / strokeMs) : wind ? ease(u) : active ? 1 : 0;
        const prep = awake * lifted * (1 - follow);
        const strike = awake * (recover ? 1 - ease(u) : follow);
        pose.prep = prep;
        pose.strike = strike;
    }
    #phasePose(pose, u, downAmount, deadAmount) {
        const { awake, strike, prep, kind, phase } = pose;
        const rest = 0.91 * deadAmount + 0.7 * downAmount * (1 - deadAmount);
        const slam = kind === 'SLAM' ? strike : 0;
        const claw = kind === 'SLAM' ? prep : 0;
        const dive = kind === 'LEAP' ? strike : 0;
        const leap = kind === 'LEAP' ? prep : 0;
        const cast = kind === 'BOLT' ? prep : 0;
        const sweep = kind === 'SWEEP' ? strike - prep : 0;
        // The boss root already rotates through the exact swept hit arc.
        const spin = kind === 'SPIN' ? strike : 0;
        const flying = kind === 'LEAP' && phase === 'ACTIVE' ? Math.sin(u * Math.PI) * awake : 0;
        pose.rest = rest;
        pose.slam = slam;
        pose.claw = claw;
        pose.dive = dive;
        pose.leap = leap;
        pose.cast = cast;
        pose.sweep = sweep;
        pose.spin = spin;
        pose.flying = flying;
    }
    #poseWyvernCore({ hips, chest, head, tail, tip, limbs }, pose) {
        const { rest, leap, slam, sweep, wave, claw, dive, cast, strike, deadAmount, seconds } =
            pose;
        // Lower the hips by the same amount the rotated legs lift the feet.
        const stance = 0.7 * rest + 0.27 * leap + 0.32 * slam;
        const ankle = limbs[0].foot.position;
        hips.position.y =
            1.68 - Math.abs(ankle.x) * Math.sin(stance) + ankle.y * (1 - Math.cos(stance));
        chest.rotation.z = 0.09 * sweep;
        chest.position.y = 0.44 + 0.045 * wave;
        chest.rotation.x =
            0.04 * wave +
            rest * 0.8 +
            slam * 0.68 -
            claw * 0.38 +
            leap * 0.25 +
            dive * 0.48 -
            cast * 0.25;
        head.rotation.x = -0.26 + 0.045 * wave - 0.18 * cast + 0.12 * strike - 0.22 * rest;
        head.rotation.y = 0.09 * Math.sin(seconds * 1.7) * (1 - deadAmount) - 0.3 * sweep;
        tail.rotation.y = 0.24 * Math.sin(seconds * 1.75) * (1 - deadAmount) - 0.35 * sweep;
        tail.rotation.x = 0.09 * rest;
        tip.rotation.y = 0.31 * Math.sin(seconds * 1.75 - 0.75) * (1 - deadAmount);
        tip.rotation.x = 0.11 * Math.sin(seconds * 2) * (1 - deadAmount) + 0.3 * rest;
        pose.stance = stance;
    }
    #poseWyvernLimb({ s, arm, hand, leg, foot, wing }, pose) {
        const { wave, prep, strike, rest, flying, spin, dive, sweep, claw, slam, cast, stance } =
            pose;
        wing.rotation.z =
            s *
            (wave * 0.06 + 0.18 * prep - 0.42 * strike - 0.32 * rest + 0.23 * flying + 0.12 * spin);
        wing.rotation.y =
            s * (0.08 + 0.12 * wave + 0.63 * rest + 0.53 * dive - 0.21 * prep) - 0.08 * sweep;
        arm.rotation.x = 0.08 * wave - 1.18 * claw + 0.38 * slam + 0.09 * rest - 0.4 * cast;
        arm.rotation.z = s * (0.18 * prep + 0.1 * wave + 0.25 * flying);
        hand.rotation.x = -0.12 - 0.52 * claw + 0.15 * strike + 0.1 * wave;
        leg.rotation.x = flying * 0.83;
        leg.rotation.z = s * stance;
        foot.rotation.z = -leg.rotation.z;
        foot.rotation.x = 0.24 * flying;
    }
    static createWyvern(THREE) {
        const builder = new WyvernMeshBuilder(THREE);
        const kit = WyvernRig.#sculptWyvern(builder);
        const { hips, chest, head, limbs, plates } = kit;
        for (const s of [-1, 1]) {
            WyvernRig.#sculptHorn(builder, head, s);
            const wing = WyvernRig.#sculptClaws(builder, kit, s);
            WyvernRig.#sculptWing(builder, wing, s);
        }
        const { root, material } = builder.build(hips);

        return new WyvernRig(
            {
                root,
                probes: {
                    head,
                    body: chest,
                    armL: limbs[0].hand,
                    armR: limbs[1].hand,
                    legL: limbs[0].foot,
                    legR: limbs[1].foot,
                },
            },
            { kit, limbs, plates, material, THREE },
        );
    }
    animate({
        seconds = 0,
        kind,
        phase,
        t = 0,
        down = false,
        dead = false,
        downAmount = Number(down),
        deadAmount = Number(dead),
        flash = 0,
        armor = 1,
        phase2 = false,
        phase2Amount = Number(phase2),
        triumph = false,
        windupMs = 310,
        activeMs = 90,
    } = {}) {
        const pose = this.#pose;
        const { kit, limbs, plates, material, THREE } = this.#resources;
        const awake = (1 - downAmount) * (1 - deadAmount);
        const wave = Math.sin(seconds * 3) * (1 - deadAmount);
        const u = THREE.MathUtils.clamp(t, 0, 1);
        const wind = phase === 'WINDUP';
        const active = phase === 'ACTIVE';
        const recover = phase === 'RECOVER';
        pose.awake = awake;
        pose.wind = wind;
        pose.active = active;
        pose.recover = recover;
        pose.kind = kind;
        pose.phase = phase;
        pose.wave = wave;
        pose.seconds = seconds;
        pose.deadAmount = deadAmount;
        this.#wyvernStrike(WyvernRig.#ease, pose, u, windupMs, activeMs, triumph);
        this.#phasePose(pose, u, downAmount, deadAmount);
        this.#poseWyvernCore(kit, pose);
        for (const limb of limbs) this.#poseWyvernLimb(limb, pose);
        const { cast } = pose;
        for (let i = 0; i < plates.length; i++)
            plates[i].scale.setScalar(i < Math.round(armor * plates.length) ? 1 : 0.001);
        material.emissive.setRGB(flash, flash * 0.93, flash * 0.78);
        material.emissive.g += 0.052 * cast;
        material.emissive.b += 0.14 * cast + 0.045 * phase2Amount;
    }
}

// Adapter for existing dynamic-load and bound animation callback contracts.

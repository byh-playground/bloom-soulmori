// Stonehorn faces +Z. Its detached pose rig drives a single opaque box batch.
export function createBoar(THREE, silver = false) {
    const root = new THREE.Group();
    const rig = new THREE.Group();
    rig.position.z = -0.4;
    const parts = [];
    const legs = [];
    const color = new THREE.Color();
    const temp = new THREE.Object3D();
    const transform = new THREE.Matrix4();
    const sides = [-1, 1];
    const chestnut = silver ? 0x596781 : 0x983f29,
        rust = silver ? 0x879bb4 : 0xb34c2e,
        mahogany = silver ? 0x344257 : 0x67281e,
        hoof = 0x302433;
    const slate = 0x615969,
        basalt = 0x47414d,
        granite = 0x766979;
    const moss = silver ? 0x43c4bb : 0x9db926,
        leaf = silver ? 0xa1f7ee : 0xc4d733;

    function joint(parent, x, y, z) {
        const node = new THREE.Group();
        node.position.set(x, y, z);
        parent.add(node);
        return node;
    }
    function box(node, tint, x, y, z, w, h, d, rx = 0, ry = 0, rz = 0, glow = 0) {
        temp.position.set(x, y, z);
        temp.scale.set(w, h, d);
        temp.rotation.set(rx, ry, rz);
        temp.updateMatrix();
        parts.push({ node, tint: new THREE.Color(tint), local: temp.matrix.clone(), glow });
    }

    const back = joint(rig, 0, 2.4, 0);
    const head = joint(back, 0, 0, 1.45);
    const sprout = joint(back, 0, 1.06, -2.13);
    box(back, mahogany, 0, -0.05, -0.24, 3.47, 2.28, 4.55);
    box(back, chestnut, 0, 0.17, -1.76, 3.26, 2.31, 2.41, -0.09);
    box(back, rust, 0, 0.28, -2.48, 2.56, 1.71, 1.22, -0.15);
    box(back, chestnut, 0, -0.23, -2.86, 1.9, 1.5, 0.67, -0.11);
    box(back, mahogany, 0, -0.83, -2.88, 1.14, 0.82, 0.52);
    box(back, rust, 0, 1.12, -1.66, 1.65, 0.76, 1.52, -0.13);
    box(back, chestnut, 0, 1.04, -2.45, 1.1, 0.51, 1.06, -0.26);
    box(sprout, mahogany, 0, 0.59, 0, 0.16, 0.97, 0.17, -0.11);
    for (const s of sides) {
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
        for (const front of [true, false]) {
            const leg = joint(rig, s * 1.37, 1.72, front ? 1.32 : -1.92);
            legs.push({ leg, front, side: s });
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
    // A short dark muzzle, paired nostrils and a deep brow keep the face
    // legible even when the camera looks steeply down the horn.
    box(head, mahogany, 0, -0.07, 0.57, 2.78, 2.4, 1.52);
    box(head, chestnut, 0, 0.12, 0.8, 2.18, 2.01, 1.5);
    box(head, 0x4e211c, 0, -0.77, 1.28, 1.52, 0.81, 0.91);
    box(head, 0x9b4334, 0, -0.6, 1.61, 1.26, 0.84, 0.62);
    box(head, 0xc26456, 0, -0.56, 1.94, 1.17, 0.72, 0.28);
    for (const s of sides) {
        box(head, 0x502124, s * 0.28, -0.57, 2.09, 0.218, 0.34, 0.06);
        box(head, mahogany, s * 1.24, 0.76, 0.63, 0.69, 0.91, 0.43, -0.28, s * 0.3, -s * 0.68);
        box(head, rust, s * 1.34, 0.9, 0.72, 0.55, 0.64, 0.39, -0.28, s * 0.3, -s * 0.68);
        box(head, 0x381c1b, s * 0.58, 0.04, 1.55, 0.72, 0.53, 0.2);
        box(head, 0xffe35e, s * 0.57, 0.04, 1.666, 0.38, 0.245, 0.088, 0, 0, s * 0.22, 1);
        box(head, chestnut, s * 0.66, 0.35, 1.56, 1.11, 0.32, 0.41, 0.19, -s * 0.2, s * 0.42);
        box(head, rust, s * 0.55, 0.91, 0.84, 0.36, 0.76, 1.22, -0.49, 0, -s * 0.27);
        box(head, chestnut, s * 1.18, -0.33, 0.81, 0.61, 0.97, 0.85, 0.07, s * 0.23, s * 0.4);
        // Overlapping ivory segments bend outward before curling up and back.
        box(head, 0xe9bd85, s * 0.97, -0.74, 1.64, 0.88, 0.52, 0.57, 0, -s * 0.25, -s * 0.25);
        box(head, 0xffdfa6, s * 1.42, -0.56, 1.81, 0.54, 0.87, 0.57, 0, 0, -s * 0.69);
        box(head, 0xffedc7, s * 1.64, 0.026, 1.78, 0.46, 0.91, 0.53, -0.14);
        box(head, 0xfff4da, s * 1.57, 0.61, 1.61, 0.36, 0.47, 0.44, -0.48, 0, s * 0.26);
    }
    box(head, mahogany, 0, 0.77, 1.24, 1.08, 0.92, 0.94, 0.68);
    box(head, 0xe95d08, 0, 0.94, 1.62, 0.83, 0.79, 0.84, 0.71, 0, 0, 0.7);
    box(head, 0xff9008, 0, 1.32, 1.99, 0.65, 0.8, 0.65, 0.66, 0, 0, 0.9);
    box(head, 0xffcc18, 0, 1.73, 2.27, 0.45, 0.68, 0.46, 0.49, 0, 0, 1);
    box(head, 0xffeb66, 0, 2.06, 2.43, 0.24, 0.32, 0.29, 0.33, 0, 0, 1);

    const material = new THREE.MeshStandardMaterial({ roughness: 0.86 });
    const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(), material, parts.length);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    root.add(mesh);
    let lastHeat = -1,
        lastArmor = -1;
    function submit(armor, heat) {
        rig.updateMatrixWorld(true);
        let count = 0;
        for (let i = 0; i < parts.length; i++) {
            const { node, tint, local, glow } = parts[i];
            if (armor <= node.userData.threshold) continue;
            transform.multiplyMatrices(node.matrixWorld, local);
            mesh.setMatrixAt(count, transform);
            if (lastArmor !== armor || (glow && lastHeat !== heat)) {
                mesh.setColorAt(count, color.copy(tint).multiplyScalar(1 + glow * heat));
            }
            count++;
        }
        mesh.count = count;
        mesh.instanceMatrix.needsUpdate = true;
        if (lastArmor !== armor || lastHeat !== heat) mesh.instanceColor.needsUpdate = true;
        lastHeat = heat;
        lastArmor = armor;
    }

    function animate({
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
    } = {}) {
        const resting = down || dead;
        const wind = phase === 'WINDUP',
            active = phase === 'ACTIVE',
            recover = phase === 'RECOVER';
        const ready = wind ? t * t * (3 - 2 * t) : 0;
        const settle = recover ? (1 - t) ** 2 : 0;
        const cycle = seconds * (phase2 ? 3.7 : 2.7);
        const breath = dead ? 0 : Math.sin(cycle);
        let pitch = 0,
            nod = 0,
            yaw = 0,
            crouch = 0,
            run = 0,
            lift = 0,
            roll = 0;
        if (resting) {
            crouch = dead ? 0.94 : 0.67;
            pitch = 0.06;
            nod = dead ? -0.14 : 0.1;
            roll = dead ? 0.18 : 0.08;
        } else if (kind === 'LEAP') {
            run = active ? Math.sin(Math.PI * t) : 0;
            const charge = ready + (active ? 1 : settle);
            pitch = 0.08 * charge;
            nod = 0.64 * charge;
            crouch = 0.1 * charge;
        } else if (kind === 'SLAM') {
            const slam = active ? Math.min(1, t / 0.38) : 0;
            const rise = ready + (active ? 1 - slam : 0);
            const impact = active ? slam : settle;
            lift = 0.85 * rise;
            pitch = -0.38 * rise + 0.16 * impact;
            nod = -0.36 * rise + 0.34 * impact;
            crouch = 0.16 * impact;
        } else if (kind === 'SWEEP' || kind === 'SPIN') {
            yaw = -0.6 * ready + (active ? -0.6 + 1.15 * Math.min(1, 3 * t) : 0.55 * settle);
            roll = -0.2 * yaw;
            nod = 0.26 * ready - 0.16 * (active ? 1 : settle);
            run = active ? 0.5 : 0;
        } else if (kind === 'BOLT') {
            const toss = active ? Math.min(1, t * 5) : 0;
            const dip = ready + (active ? 1 - toss : 0);
            nod = 0.51 * dip - 0.45 * (toss + settle);
            pitch = 0.11 * dip - 0.14 * (toss + settle);
            crouch = 0.12 * dip;
        }
        const gallop = seconds * 22;
        const trot = resting || kind ? 0 : stride * 0.52;
        back.position.y =
            2.4 + breath * 0.045 - crouch + lift * 0.58 + run * Math.abs(Math.sin(gallop)) * 0.19;
        back.rotation.set(pitch, 0, roll);
        head.rotation.set(nod + 0.033 * breath, yaw, 0);
        sprout.rotation.z = dead ? 1.45 : 0.16 * Math.sin(cycle + 0.6) + run * 0.41;
        for (const { leg, front, side } of legs) {
            const step = (front ? 1 : -1) * (run * Math.sin(gallop + side * 0.56) + trot * side);
            leg.rotation.x =
                step * 0.59 - (front ? lift * 0.86 : 0) + (resting ? (front ? -0.74 : 0.74) : 0);
            // Project the lowest corner of the tilted split hoof onto the floor.
            const angle = leg.rotation.x;
            const contact =
                1.43 * Math.cos(angle) +
                0.22 * Math.sin(angle) +
                0.27 * Math.cos(angle - 0.08) +
                0.536 * Math.abs(Math.sin(angle - 0.08));
            leg.position.y = contact + Math.max(0, step) * 0.24 + (front ? lift : 0);
        }
        material.emissive.setRGB(flash * 0.95, flash * 0.7, flash * 0.48);
        submit(armor, dead ? 0 : 0.45 + (phase2 ? 0.45 : 0) + ready * 1.4 + (down ? 0.75 : 0));
    }
    animate();
    return { root, animate };
}

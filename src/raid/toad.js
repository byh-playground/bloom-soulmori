// One vertex-coloured mesh per moving assembly. Local +Z points out of the mouth.
export function createToad(THREE) {
    const root = new THREE.Group();
    const frame = new THREE.Group();
    root.add(frame);
    const skin = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 });
    const bronze = skin.clone();
    bronze.roughness = 0.66;
    bronze.metalness = 0.17;
    const gem = new THREE.MeshBasicMaterial({ color: 0x80ffbb, toneMapped: false });
    const cube = new THREE.BoxGeometry();
    const colors = new THREE.Color();
    const matrix = new THREE.Matrix4();
    const rotation = new THREE.Euler();
    const point = new THREE.Vector3();
    const sides = [-1, 1];

    function assembly(parent, name, material, build) {
        const vertices = [],
            tints = [],
            indices = [];
        function add(geometry, tint, x, y, z, w, h, d, rx = 0, ry = 0, rz = 0) {
            const start = vertices.length / 3;
            matrix.makeRotationFromEuler(rotation.set(rx, ry, rz, 'YXZ'));
            colors.setHex(tint);
            const positions = geometry.getAttribute('position');
            for (let i = 0; i < positions.count; i++) {
                point.fromBufferAttribute(positions, i);
                point.set(point.x * w, point.y * h, point.z * d).applyMatrix4(matrix);
                vertices.push(point.x + x, point.y + y, point.z + z);
                tints.push(colors.r, colors.g, colors.b);
            }
            for (const index of geometry.index.array) indices.push(start + index);
        }
        const box = (...params) => add(cube, ...params);
        function ring(tint, y, bottom, top, height, count = 16) {
            const shell = new THREE.CylinderGeometry(
                top,
                bottom,
                height,
                count,
                1,
                false,
                Math.PI / count,
            );
            add(shell, tint, 0, y, 0, 1, 1, 1);
            shell.dispose();
        }
        build(box, ring);
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
        geometry.setAttribute('color', new THREE.Float32BufferAttribute(tints, 3));
        geometry.setIndex(indices);
        geometry.computeVertexNormals();
        const mesh = new THREE.Mesh(geometry, material);
        mesh.name = name;
        mesh.castShadow = mesh.receiveShadow = true;
        parent.add(mesh);
        return mesh;
    }
    const moss = 0x477e46,
        fern = 0x659d4e,
        green = 0x34663e,
        pine = 0x25513b;
    const cream = 0xffdda0,
        sand = 0xd4a773,
        red = 0xc83121,
        wine = 0x87201c;
    const gold = 0xe89c42,
        brass = 0xb17435,
        dark = 0x633b23;
    assembly(frame, 'Bell keeper / body', skin, (box) => {
        box(green, 0, 1, -0.3, 3.9, 1.63, 3.25);
        box(pine, 0, 1.08, -1.45, 3.47, 1.3, 1.63);
        box(sand, 0, 0.55, -1.95, 1.69, 0.72, 0.74);
        box(moss, 0, 1.74, 0.82, 3.47, 1.17, 2.64);
        box(fern, 0, 1.73, 1.74, 2.92, 0.7, 1.32);
        box(moss, 0, 1.93, 2.11, 1.04, 0.57, 0.79);
        box(0x251421, 0, 1.37, 1.94, 2.48, 0.33, 0.91);
        box(0x722933, 0, 1.08, 1.87, 2.15, 0.51, 0.7);
        for (const side of sides) {
            // Folded rear legs, visible even from behind the bell.
            box(pine, side * 1.95, 0.84, -1, 1.38, 1.53, 1.97, 0, side * 0.18);
            box(moss, side * 2.2, 1.01, -0.63, 1.14, 1.19, 1.42, 0.18, side * 0.12);
            box(fern, side * 2.25, 1.54, -0.63, 0.65, 0.24, 0.86, 0.17);
            box(green, side * 2.49, 0.38, -0.53, 0.82, 0.61, 1.7);
            box(moss, side * 2.57, 0.24, -0.02, 0.98, 0.48, 1.21);
            for (let i = -1; i <= 1; i++)
                box(
                    cream,
                    side * 2.57 + 0.323 * i,
                    0.16,
                    0.57 - 0.11 * Math.abs(i),
                    0.253,
                    0.32,
                    0.47,
                );
            box(red, side * 1.42, 1.63, -0.44, 0.28, 1.22, 3.3);
            box(wine, side * 1.39, 1.37, -2.17, 0.245, 1.26, 0.33, 0.25);
            box(moss, side * 1.13, 1.02, -1.97, 0.71, 0.96, 0.71);
            box(red, side * 1.62, 1.64, 0.77, 0.3, 1.32, 0.76, 0, side * 0.3, side * 0.26);
            // The brow projects over the pupil, leaving the eye readable from above.
            box(green, side * 1.06, 2.06, 1.29, 1.18, 0.96, 1.71);
            box(moss, side * 1.14, 2.31, 1.51, 0.88, 0.71, 1.07);
            box(0x173a29, side * 0.974, 2.11, 2.158, 0.99, 0.74, 0.45, 0, side * 0.15);
            box(0xffbc05, side * 0.974, 2.11, 2.345, 0.87, 0.63, 0.45, 0, side * 0.15);
            box(0x22150e, side * 0.87, 2.1, 2.593, 0.194, 0.48, 0.08, 0, side * 0.15);
            box(0x325e33, side * 1.02, 2.43, 2.22, 1.33, 0.32, 0.76, 0, side * 0.18, side * 0.33);
            box(fern, side * 1.02, 2.55, 2.246, 1.34, 0.17, 0.77, 0, side * 0.18, side * 0.33);
            box(0x122d21, side * 0.224, 1.987, 2.516, 0.103, 0.115, 0.068);
            box(fern, side * 1.3, 1.64, 2.03, 0.69, 0.51, 0.77, 0, side * 0.22);
            box(cream, side * 1.43, 1.43, 2.26, 0.35, 0.44, 0.39, 0, side * 0.19, side * 0.12);
        }
    });
    const jaw = assembly(frame, 'Bell keeper / throat', skin, (box) => {
        box(sand, 0, -0.74, 0.32, 1.99, 0.82, 1.32, 0.24);
        box(0xefc38d, 0, -0.54, 0.56, 2.39, 0.76, 1.13, 0.21);
        box(cream, 0, -0.28, 0.82, 2.69, 0.38, 0.98, 0.09);
        box(0x9a2736, 0, -0.05, 0.78, 2.11, 0.15, 0.84);
        box(0xef6256, 0, 0.012, 0.9, 1.56, 0.14, 0.55);
    });
    jaw.position.set(0, 1.39, 1.18);
    const arms = sides.map((side) => {
        const arm = assembly(frame, 'Bell keeper / foreleg', skin, (box) => {
            box(green, side * 0.21, -0.2, 0.06, 0.79, 0.83, 0.94, 0, 0, side * 0.36);
            box(moss, side * 0.43, -0.55, 0.48, 0.77, 0.87, 0.86, -0.42);
            box(fern, side * 0.46, -0.44, 0.67, 0.61, 0.42, 0.7, -0.42);
            box(moss, side * 0.36, -1, 0.96, 1.06, 0.49, 1.07);
            for (let i = -1; i <= 1; i++) {
                box(
                    cream,
                    side * 0.36 + i * 0.376,
                    -1.04,
                    1.47 - 0.084 * Math.abs(i),
                    0.3,
                    0.41,
                    0.64,
                    0.04,
                );
            }
        });
        arm.position.set(side * 1.49, 1.25, 1.04);
        return arm;
    });
    const bell = assembly(frame, 'Bell keeper / temple bell', bronze, (box, ring) => {
        ring(0x46251a, 0.035, 2.35, 2.38, 0.12);
        ring(brass, 0.23, 2.5, 2.36, 0.4);
        ring(gold, 0.09, 2.52, 2.47, 0.094);
        ring(0x8b5329, 1.34, 2.32, 1.54, 2.02);
        ring(0xbd7f38, 2.35, 1.6, 1.31, 0.28);
        ring(dark, 2.526, 1.28, 0.86, 0.15);
        ring(brass, 2.61, 0.88, 0.72, 0.14);
        for (let i = 0; i < 12; i++) {
            const angle = (i * Math.PI) / 6,
                x = Math.sin(angle),
                z = Math.cos(angle);
            box(
                i % 2 === 0 ? 0xb47838 : 0x9e602c,
                1.934 * x,
                1.345,
                1.934 * z,
                0.55,
                2.09,
                0.151,
                -0.366,
                angle,
                0,
            );
            box(0xd48d41, 2.385 * x, 0.365, 2.385 * z, 0.67, 0.29, 0.27, 0, angle);
            box(0xe29c4f, 1.585 * x, 2.31, 1.585 * z, 0.49, 0.16, 0.17, 0, angle);
        }
        ring(wine, 0.91, 2.25, 2.15, 0.23, 24);
        ring(red, 0.998, 2.26, 2.189, 0.168, 24);
        ring(red, 2.69, 0.85, 0.8, 0.183);
        for (const side of sides) {
            box(brass, side * 0.394, 2.941, 0, 0.26, 0.62, 0.39);
            box(wine, side * 2.216, 0.963, 0, 0.43, 0.51, 0.6);
            box(red, side * 2.36, 0.933, 0, 0.47, 0.45, 0.41, 0, 0, side * 0.55);
            box(red, side * 0.15, 0.6, -2.35, 0.175, 0.86, 0.178, -0.28, 0, side * 0.19);
        }
        box(0xce904f, 0, 3.19, 0, 1.02, 0.25, 0.39);
    });
    const tassels = assembly(bell, 'Bell keeper / knots', skin, (box) => {
        for (const s of sides) {
            box(wine, s * 2.57, -0.375, 0, 0.211, 0.98, 0.264, 0, 0, s * 0.47);
            box(red, s * 2.64, -0.446, 0.04, 0.156, 0.75, 0.24, 0, 0, s * 0.45);
            box(gold, s * 2.81, -0.838, 0, 0.52, 0.306, 0.518, 0, 0, s * 0.23);
            for (let i = -1; i <= 1; i++) {
                box(
                    i === 0 ? red : wine,
                    s * 2.91 + i * 0.195,
                    -1.284,
                    0,
                    0.231,
                    0.69,
                    0.514,
                    0,
                    0,
                    s * 0.19 + i * 0.139,
                );
            }
        }
    });
    tassels.position.y = 0.92;
    const clapper = assembly(bell, 'Bell keeper / jade clapper', gem, (box) => {
        box(0xffffff, 0, -0.173, 0, 0.4, 0.44, 0.4);
    });
    clapper.position.set(0, 0.07, 1.52);
    cube.dispose();

    function animate({
        seconds = 0,
        kind,
        phase,
        t = 0,
        down = false,
        dead = false,
        flash = 0,
        armor = 1,
        phase2 = false,
    }) {
        const sin = Math.sin;
        const idle = sin(seconds * 3.5);
        const wind = phase === 'WINDUP',
            active = phase === 'ACTIVE',
            recover = phase === 'RECOVER';
        const prep = wind ? t * t * (3 - 2 * t) : 0;
        const release = active ? 1 - t : 0;
        const settle = recover ? 1 - t : 0;
        const wave = kind === 'SPIN';
        const jumping = kind === 'LEAP';
        const toss = kind === 'BOLT';
        const stomp = kind === 'SLAM';
        const disabled = dead || down;
        const raise = disabled ? 0 : wave ? prep : stomp ? prep * 0.72 : 0;
        const impact = (wave || stomp) && active ? Math.pow(release, wave ? 9 : 2) : 0;
        const leap = jumping && active ? sin(t * Math.PI) : 0;
        const spit = toss ? prep + release * release : 0;
        const squash = dead
            ? 0.64
            : down
              ? 0.37
              : (jumping ? 0.31 * prep + 0.18 * settle : 0) + impact * 0.39;
        const bounce = disabled ? 0 : 0.026 * idle + 0.13 * raise + 0.12 * leap;
        frame.scale.set(
            1 + squash * 0.18 - bounce * 0.27,
            1 - squash + bounce,
            1 + squash * 0.11 - 0.32 * impact,
        );
        bell.position.set(
            0,
            2.53 + raise * 0.67 + leap * 0.25 + spit * 0.13 - impact * 0.64 - (down ? 0.39 : 0),
            -0.39 + 0.91 * impact,
        );
        bell.scale.set(1 / frame.scale.x, 1 / frame.scale.y, 1 / frame.scale.z);
        bell.rotation.set(
            -0.2 + 0.095 * raise + 0.24 * impact - 0.19 * spit - 0.16 * leap,
            0,
            dead ? 0.19 : down ? -0.17 : 0.02 * idle,
        );
        tassels.rotation.x = 0.06 * idle + 0.45 * raise - 0.47 * impact + 0.25 * leap;
        clapper.rotation.x = 0.26 * idle + 0.85 * raise - 0.85 * impact;
        const open = disabled
            ? 0.21
            : 0.032 + 0.03 * idle + 0.66 * raise + 0.53 * spit + 0.21 * leap + 0.24 * impact;
        jaw.position.y = 1.45 + 0.2 * open;
        jaw.rotation.x = open;
        for (let i = 0; i < arms.length; i++) {
            const arm = arms[i];
            arm.scale.set(1, 1 + 0.37 * raise, 1 + 0.31 * raise);
            arm.rotation.x = -2.17 * raise - 0.77 * leap + 0.12 * impact;
            arm.rotation.z = sides[i] * (0.24 * raise + 0.16 * leap);
        }
        const glow = phase2 ? 0xff7c24 : 0x64ffaf;
        gem.color.setHex(glow).multiplyScalar(1.48 + raise + 0.21 * idle);
        gem.visible = !dead && impact < 0.48;
        bronze.color.setScalar(0.68 + 0.32 * armor);
        skin.emissive.setRGB(flash * 0.91, flash * 0.8, flash * 0.58);
        bronze.emissive.setRGB(
            flash * 0.99 + (phase2 ? 0.105 : 0) + raise * 0.12,
            flash * 0.68 + raise * 0.04,
            flash * 0.45,
        );
    }
    animate({});
    return { root, animate };
}

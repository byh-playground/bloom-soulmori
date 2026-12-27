// One vertex-coloured mesh per moving assembly. Local +Z points out of the mouth.
const sides = [-1, 1];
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

class ToadAssembler {
    #scratch;
    constructor(THREE, cube) {
        this.#scratch = {
            THREE,
            cube,
            colors: new THREE.Color(),
            matrix: new THREE.Matrix4(),
            rotation: new THREE.Euler(),
            point: new THREE.Vector3(),
        };
    }
    static createToadAssembler(THREE) {
        const cube = new THREE.BoxGeometry();
        return new ToadAssembler(THREE, cube);
    }
    get colors() {
        return this.#scratch.colors;
    }
    dispose() {
        this.#scratch.cube.dispose();
    }
    assembly(parent, name, material, build) {
        const { THREE, cube, colors, matrix, rotation, point } = this.#scratch;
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
}

export class ToadRig {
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
    static #sculptToadBody(assembly, frame, skin) {
        assembly(frame, 'Bell keeper / body', skin, (box) => {
            box(green, 0, 1, -0.3, 3.9, 1.63, 3.25);
            box(pine, 0, 1.08, -1.45, 3.47, 1.3, 1.63);
            box(sand, 0, 0.55, -1.95, 1.69, 0.72, 0.74);
            box(moss, 0, 1.74, 0.82, 3.47, 1.17, 2.64);
            box(fern, 0, 1.73, 1.74, 2.92, 0.7, 1.32);
            box(fern, 0, 1.86, 2.11, 1.14, 0.73, 0.83);
            box(0x171a20, 0, 1.585, 2.555, 0.72, 0.215, 0.117);
            box(fern, 0, 1.435, 2.335, 2.28, 0.312, 0.21);
            box(green, 0, 1.32, 1.94, 2.48, 0.33, 0.91);
            box(cream, 0, 1.055, 1.87, 2.15, 0.51, 0.7);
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
                // Keep the bell tethered to the harness before the paws reach it.
                box(wine, side * 1.29, 2.68, -0.825, 0.25, 1.14, 0.33);
                box(wine, side * 1.39, 1.37, -2.17, 0.245, 1.26, 0.33, 0.25);
                box(moss, side * 1.13, 1.02, -1.97, 0.71, 0.96, 0.71);
                box(red, side * 1.62, 1.64, 0.77, 0.3, 1.32, 0.76, 0, side * 0.3, side * 0.26);
                box(moss, side * 1.06, 2.05, 1.29, 1.18, 0.96, 1.71);
                box(fern, side * 1.02, 2.13, 1.965, 1.04, 0.91, 1.07);
                box(fern, side * 1.26, 1.64, 2.04, 0.78, 0.54, 0.82, 0, side * 0.22);
                box(0x171a20, side * 0.923, 2.045, 2.547, 0.357, 0.36, 0.131);
            }
        });
    }
    static #sculptToadLimbs(assembly, frame, skin) {
        const jaw = assembly(frame, 'Bell keeper / throat', skin, (box) => {
            box(sand, 0, -0.74, 0.32, 1.99, 0.82, 1.32, 0.24);
            box(0xefc38d, 0, -0.54, 0.56, 2.39, 0.76, 1.13, 0.21);
            box(cream, 0, -0.28, 0.82, 2.69, 0.38, 0.98, 0.09);
        });
        jaw.position.set(0, 1.45, 1.18);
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
        return { jaw, arms };
    }
    static #sculptBellShell(assembly, root, bronze) {
        // Keep the bronze shell rigid when the soft body squashes below it.
        const bell = assembly(root, 'Bell keeper / temple bell', bronze, (box, ring) => {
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
        return bell;
    }
    static #sculptBellAttachments(assembly, bell, skin, gem) {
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
        return { tassels, clapper };
    }
    static #createToadProbes(THREE, frame, arms) {
        // Body, eyes and hind feet share a mesh. Keep the probes on their actual
        // transform chains so diagnostics measure the paws, not a static shoulder.
        function probe(parent, x, y, z) {
            const node = new THREE.Object3D();
            node.position.set(x, y, z);
            parent.add(node);
            return node;
        }
        return {
            body: probe(frame, 0, 1, -0.3),
            head: probe(frame, 0, 2.05, 2.5),
            armL: probe(arms[0], -0.36, -1, 0.96),
            armR: probe(arms[1], 0.36, -1, 0.96),
            legL: probe(frame, -2.57, 0.24, -0.02),
            legR: probe(frame, 2.57, 0.24, -0.02),
        };
    }
    static #raisedFor(wave, stomp, lift) {
        if (wave) return lift;
        return stomp ? lift * 0.72 : 0;
    }
    static #bellImpact(ease, pose, t, stroke) {
        if (pose.wave) return stroke * (pose.active ? 1 - ease(t / 0.3) : 1);
        if (!pose.stomp || pose.triumph) return 0;
        return pose.recover ? 1 - ease(t) : stroke;
    }
    #strikeBell(ease, pose, t, windupMs, activeMs) {
        const { awake, wind, active, wave, stomp, triumph } = pose;
        // The bell travels down during the last part of preparation. The wave
        // starts at activation, while a close strike lands at 38% of ACTIVE.
        const hitMs = stomp ? activeMs * 0.38 : 0;
        const strokeMs = (windupMs + hitMs) / 2;
        const elapsed = wind ? t * windupMs : active ? windupMs + t * activeMs : 0;
        const stroke = ease((elapsed - strokeMs) / strokeMs);
        const lift = triumph ? t : ease(elapsed / strokeMs) * (1 - stroke);
        const raise = awake * ToadRig.#raisedFor(wave, stomp, lift);
        pose.raise = raise;
        pose.impact = awake * ToadRig.#bellImpact(ease, pose, t, stroke);
    }
    static #jumpCrouch(ease, pose, t, prep) {
        if (!pose.jumping) return 0;
        if (pose.wind) return 0.31 * prep;
        if (pose.active) return 0.31 * (1 - ease(t / 0.28)) + 0.18 * ease((t - 0.8) / 0.2);
        return pose.recover ? 0.18 * (1 - ease(t)) : 0;
    }
    #poseToadBody({ frame, bell, tassels, clapper }, pose) {
        const { awake, raise, impact, leap, spit, crouch, idle, downAmount, deadAmount } = pose;
        const squash =
            0.64 * deadAmount +
            0.37 * downAmount * (1 - deadAmount) +
            awake * crouch +
            impact * 0.39;
        const bounce = 0.026 * idle + 0.13 * raise + 0.12 * leap;
        frame.scale.set(
            1 + squash * 0.18 - bounce * 0.27,
            1 - squash + bounce,
            1 + squash * 0.11 - 0.32 * impact,
        );
        bell.position.set(
            0,
            2.53 +
                raise * 0.67 +
                leap * 0.25 +
                spit * 0.13 -
                impact * 0.64 -
                0.39 * downAmount * (1 - deadAmount),
            -0.39 + 0.91 * impact,
        );
        bell.position.multiply(frame.scale);
        bell.rotation.set(
            -0.2 + 0.095 * raise + 0.24 * impact - 0.19 * spit - 0.16 * leap,
            0,
            0.19 * deadAmount - 0.17 * downAmount * (1 - deadAmount) + 0.02 * idle,
        );
        tassels.scale.y = 1 - 0.35 * deadAmount;
        tassels.rotation.x = 0.06 * idle + 0.45 * raise - 0.47 * impact + 0.25 * leap;
        clapper.rotation.x = 0.26 * idle + 0.85 * raise - 0.85 * impact;
    }
    #poseToadLimbs({ jaw, arms }, pose) {
        const { awake, idle, raise, spit, leap, impact } = pose;
        const puff =
            0.21 * (1 - awake) +
            0.032 * awake +
            0.03 * idle +
            0.66 * raise +
            0.53 * spit +
            0.21 * leap +
            0.24 * impact;
        jaw.scale.set(1 + puff * 0.14, 1 + puff * 0.13, 1 + puff * 0.24);
        for (let i = 0; i < arms.length; i++) {
            const arm = arms[i];
            arm.scale.set(1, 1 + 0.37 * raise, 1 + 0.31 * raise);
            arm.rotation.x = -2.17 * raise - 0.77 * leap;
            arm.rotation.z = sides[i] * (0.24 * raise + 0.16 * leap);
        }
    }
    #tintToad({ gem, colors, clapper, bronze, skin }, pose) {
        const { flash, armor, phase2Amount, raise, idle, impact, deadAmount } = pose;
        gem.color
            .setHex(0x64ffaf)
            .lerp(colors.setHex(0xff7c24), phase2Amount)
            .multiplyScalar(1.48 + raise + 0.21 * idle);
        // Retract the clapper into the bell instead of toggling a bright mesh.
        clapper.position.y = 0.07 + 0.48 * Math.max(impact, deadAmount);
        bronze.color.setScalar(0.68 + 0.32 * armor);
        skin.emissive.setRGB(flash * 0.91, flash * 0.8, flash * 0.58);
        bronze.emissive.setRGB(
            flash * 0.99 + 0.105 * phase2Amount + raise * 0.12,
            flash * 0.68 + raise * 0.04,
            flash * 0.45,
        );
    }
    static createToad(THREE) {
        const root = new THREE.Group();
        const frame = new THREE.Group();
        root.add(frame);
        const skin = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 });
        const bronze = skin.clone();
        bronze.roughness = 0.66;
        bronze.metalness = 0.17;
        const gem = new THREE.MeshBasicMaterial({ color: 0x80ffbb, toneMapped: false });
        const assembler = ToadAssembler.createToadAssembler(THREE);
        const assembly = assembler.assembly.bind(assembler);
        const { colors } = assembler;
        ToadRig.#sculptToadBody(assembly, frame, skin);
        const { jaw, arms } = ToadRig.#sculptToadLimbs(assembly, frame, skin);
        const bell = ToadRig.#sculptBellShell(assembly, root, bronze);
        const { tassels, clapper } = ToadRig.#sculptBellAttachments(assembly, bell, skin, gem);
        assembler.dispose();
        const probes = ToadRig.#createToadProbes(THREE, frame, arms);
        const nodes = { frame, bell, tassels, clapper, jaw, arms, skin, bronze, gem, colors };
        return new ToadRig({ root, probes }, { nodes });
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
        const { nodes } = this.#resources;
        const awake = (1 - downAmount) * (1 - deadAmount);
        const idle = Math.sin(seconds * 3.5) * awake;
        const wind = phase === 'WINDUP';
        const active = phase === 'ACTIVE';
        const recover = phase === 'RECOVER';
        const wave = kind === 'SPIN';
        const jumping = kind === 'LEAP';
        const stomp = kind === 'SLAM';
        pose.awake = awake;
        pose.idle = idle;
        pose.wind = wind;
        pose.active = active;
        pose.recover = recover;
        pose.wave = wave;
        pose.stomp = stomp;
        pose.triumph = triumph;
        pose.jumping = jumping;
        this.#strikeBell(ToadRig.#ease, pose, t, windupMs, activeMs);
        const air = jumping && active ? t : 0;
        const leap = Math.sin(air * Math.PI) * awake;
        const prep = wind ? ToadRig.#ease(t) : 0;
        const spit = kind === 'BOLT' ? awake * (prep + (active ? 1 - ToadRig.#ease(t) : 0)) : 0;
        pose.leap = leap;
        pose.spit = spit;
        pose.crouch = ToadRig.#jumpCrouch(ToadRig.#ease, pose, t, prep);
        pose.downAmount = downAmount;
        pose.deadAmount = deadAmount;
        pose.flash = flash;
        pose.armor = armor;
        pose.phase2Amount = phase2Amount;
        this.#poseToadBody(nodes, pose);
        this.#poseToadLimbs(nodes, pose);
        this.#tintToad(nodes, pose);
    }
}

// Adapter for existing dynamic-load and bound animation callback contracts.

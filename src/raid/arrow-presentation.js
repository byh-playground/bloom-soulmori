import { SHOT } from './simulation/archer-specialties.js';
import { ResonanceRules } from './simulation/resonance.js';
import { InstanceLayer } from '../vendor/gamekit/three-kit.js';
import { ObjectPool } from '../vendor/gamekit/object-pool.js';
import { RaidArrowPath } from './simulation/arrow-arc.js';

// Room for a 2,048-arrow checkpoint and the live overlap of 30 seven-unit rosters.
const ARROW_CAPACITY = 8192;
const TRAIL_WINDOW = 0.24;

const projectileStyles = [
    {
        name: 'normal',
        width: 0.08,
        length: 0.95,
        color: 0xfef9c3,
        glow: 0x38bdf8,
        strength: 0.75,
    },
    {
        name: 'scatter',
        width: 0.12,
        length: 1.15,
        color: 0xfde047,
        glow: 0xf59e0b,
        strength: 1.2,
    },
    {
        name: 'soul',
        width: 0.08,
        length: 0.95,
        color: 0xc4b5fd,
        glow: 0x8b5cf6,
        strength: 0.75,
    },
    {
        name: 'soul scatter',
        width: 0.12,
        length: 1.15,
        color: 0xc4b5fd,
        glow: 0x8b5cf6,
        strength: 1.2,
    },
];

function upload(attribute, count) {
    attribute.clearUpdateRanges();
    attribute.addUpdateRange(0, count * attribute.itemSize);
    attribute.needsUpdate = true;
}

function createArrowMeshes(THREE, scene, makeBox) {
    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    const matrix = new THREE.Matrix4();
    function layer(name, width, length, color, emissive, emissiveIntensity, z = 0) {
        const box = makeBox(width, width, length, color, {
            emissive,
            emissiveIntensity,
            castShadow: false,
            receiveShadow: false,
        });
        box.position.z = z;
        box.updateMatrix();
        const mesh = new THREE.InstancedMesh(box.geometry, box.material, ARROW_CAPACITY);
        mesh.name = name;
        mesh.castShadow = box.castShadow;
        mesh.receiveShadow = box.receiveShadow;
        mesh.frustumCulled = false;
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        mesh.setMatrixAt(0, zero);
        mesh.count = 1;
        mesh.visible = false;
        scene.add(mesh);
        return { mesh, matrix: box.matrix, count: 0 };
    }

    const shafts = projectileStyles.map(({ name, width, length, color, glow, strength }) =>
        layer('Raid Arrow Shaft ' + name, width, length, color, glow, strength),
    );
    const tips = [
        layer('Raid Arrow Tip normal', 0.13, 0.24, 0x7dd3fc, 0x38bdf8, 1, 0.52),
        layer('Raid Arrow Tip scatter', 0.18, 0.24, 0xffffff, 0x38bdf8, 1, 0.52),
    ];
    const accents = {
        [SHOT.heavy]: layer('Raid Arrow / heavy amber spear', 0.19, 1.76, 0xffd477, 0xf6a43c, 1.38),
        [SHOT.seed]: layer('Raid Arrow / green seed', 0.24, 0.4, 0xd9ff87, 0x84cc16, 1.18, 0.34),
        [SHOT.burst]: layer('Raid Arrow / cyan streak', 0.1, 1.34, 0xa3edff, 0x38bdf8, 1.35),
    };
    const layers = [...shafts, ...tips, ...Object.values(accents)];
    function addBox(target, arrow) {
        matrix.multiplyMatrices(arrow.group.matrix, target.matrix);
        target.mesh.setMatrixAt(target.count++, matrix);
    }

    return {
        begin() {
            for (const target of layers) target.count = 0;
        },
        add(arrow, family) {
            const accent = accents[family];
            arrow.group.updateMatrix();
            const soul = arrow.shooter.isUserSoul;
            if (accent) {
                addBox(accent, arrow);
                if (family === SHOT.seed) addBox(shafts[soul ? 2 : 0], arrow);
                return;
            }
            const scatter = arrow.isScatter ? 1 : 0;
            addBox(shafts[(soul ? 2 : 0) + scatter], arrow);
            addBox(tips[scatter], arrow);
        },
        submit() {
            for (const { mesh, count } of layers) {
                mesh.count = count;
                mesh.visible = count > 0;
                if (count) upload(mesh.instanceMatrix, count);
            }
        },
    };
}

function trailOpacity(echo, owned, scatter) {
    if (echo) return 0.73;
    if (!owned) return 0.28;
    return scatter ? 0.9 : 0.65;
}
function createTrailBuffer(THREE, scene) {
    const positions = new THREE.BufferAttribute(new Float32Array(ARROW_CAPACITY * 6), 3).setUsage(
        THREE.DynamicDrawUsage,
    );
    const colors = new THREE.BufferAttribute(new Float32Array(ARROW_CAPACITY * 8), 4).setUsage(
        THREE.DynamicDrawUsage,
    );
    const trailGeometry = new THREE.BufferGeometry();
    trailGeometry.setAttribute('position', positions);
    trailGeometry.setAttribute('color', colors);
    trailGeometry.setDrawRange(0, 2);
    trailGeometry.boundingSphere = new THREE.Sphere();
    const trails = new THREE.LineSegments(
        trailGeometry,
        new THREE.LineBasicMaterial({ vertexColors: true, transparent: true }),
    );
    trails.name = 'Raid Arrow Trails';
    trails.frustumCulled = false;
    trails.visible = false;
    scene.add(trails);

    return { positions, colors, trailGeometry, trails };
}

function createArrowTrails(THREE, scene) {
    const accentTrails = {
        [SHOT.heavy]: new THREE.Color(0xffc76b),
        [SHOT.seed]: new THREE.Color(0xb7ec73),
        [SHOT.burst]: new THREE.Color(0x9eeeff),
    };
    const trailWindow = { [SHOT.heavy]: 0.47, [SHOT.seed]: 0.31, [SHOT.burst]: 0.33 };
    const { positions, colors, trailGeometry, trails } = createTrailBuffer(THREE, scene);
    const normalTrail = new THREE.Color(0x7dd3fc);
    const scatterTrail = new THREE.Color(0xfde047);
    const soulTrail = new THREE.Color(0xc4b5fd);
    const cameraProjection = new THREE.Matrix4();
    const projected = new THREE.Vector3();
    const trailRecords = new WeakMap();
    const orderedTrails = [];

    function addTrail(arrow, progress, family) {
        const window = trailWindow[family] ?? TRAIL_WINDOW;
        let record = trailRecords.get(arrow);
        const head = arrow.group.position;
        if (!record) {
            const tail = RaidArrowPath.sample(
                new THREE.Vector3(),
                arrow,
                Math.max(0, progress - window),
            );
            // The independent lines sorted around their first rendered bounds.
            const center = new THREE.Vector3(
                (Math.fround(tail.x) + Math.fround(head.x)) * 0.5,
                (Math.fround(tail.y) + Math.fround(head.y)) * 0.5,
                (Math.fround(tail.z) + Math.fround(head.z)) * 0.5,
            );
            record = { arrow, tail, center, depth: 0, family };
            trailRecords.set(arrow, record);
        } else {
            RaidArrowPath.sample(record.tail, arrow, Math.max(0, progress - window));
        }
        record.depth = projected.copy(record.center).applyMatrix4(cameraProjection).z;
        orderedTrails.push(record);
    }

    function submitTrails() {
        const count = orderedTrails.length;
        trails.visible = count > 0;
        if (!count) return;
        orderedTrails.sort((a, b) => b.depth - a.depth || a.arrow.order - b.arrow.order);
        trailGeometry.boundingSphere.center.copy(orderedTrails[Math.floor(count / 2)].center);
        trailGeometry.setDrawRange(0, count * 2);
        for (let i = 0; i < count; i++) {
            const { arrow, tail } = orderedTrails[i];
            const head = arrow.group.position;
            const { isUserSoul, isPlayer } = arrow.shooter;
            const echo = ResonanceRules.isResonance(arrow.shot) && arrow.shot !== SHOT.resonance;
            const color =
                accentTrails[orderedTrails[i].family] ??
                (isUserSoul ? soulTrail : arrow.isScatter ? scatterTrail : normalTrail);
            const opacity = trailOpacity(echo, isPlayer || isUserSoul, arrow.isScatter);
            positions.setXYZ(i * 2, tail.x, tail.y, tail.z);
            positions.setXYZ(i * 2 + 1, head.x, head.y, head.z);
            colors.setXYZW(i * 2, color.r, color.g, color.b, opacity);
            colors.setXYZW(i * 2 + 1, color.r, color.g, color.b, opacity);
        }
        upload(positions, count * 2);
        upload(colors, count * 2);
    }

    return {
        begin(arrows, camera) {
            orderedTrails.length = 0;
            if (arrows.length) {
                cameraProjection.compose(camera.position, camera.quaternion, camera.scale);
                if (camera.parent) cameraProjection.premultiply(camera.parent.matrixWorld);
                cameraProjection
                    .invert()
                    .premultiply(camera.projectionMatrix)
                    .multiply(scene.matrixWorld);
            }
        },
        add: addTrail,
        submit: submitTrails,
    };
}
export function createArrowPresentation(THREE, scene, makeBox) {
    const meshes = createArrowMeshes(THREE, scene, makeBox);
    const trails = createArrowTrails(THREE, scene);
    return {
        render(arrows, camera, progressOf, presentedFlight, onArrow) {
            meshes.begin();
            trails.begin(arrows, camera);
            for (const arrow of arrows) {
                onArrow?.(arrow);
                if (!arrow.group.visible || arrow.age < -1e-8) continue;
                const family = ResonanceRules.arrowFamily(arrow);
                meshes.add(arrow, family);
                trails.add(arrow, presentedFlight?.(arrow) ?? progressOf(arrow), family);
            }
            meshes.submit();
            trails.submit();
        },
    };
}

export function createStuckArrowPresentation(three, torso, makeBox) {
    const capacity = 45;
    const template = makeBox(0.07, 0.07, 0.75, 0xe0f2fe, {
        emissive: 0x0284c7,
        emissiveIntensity: 0.6,
        castShadow: false,
        receiveShadow: false,
    });
    const batch = new InstanceLayer(three, {
        geometry: template.geometry,
        material: template.material,
        capacity,
        instanceEmissive: true,
    });
    const scale = template.scale;
    template.material.dispose();
    batch.mesh.name = 'Raid Stuck Arrows';
    batch.mesh.castShadow = template.castShadow;
    batch.mesh.receiveShadow = template.receiveShadow;
    batch.mesh.frustumCulled = true;
    torso.add(batch.mesh);

    const normalColor = new three.Color(0xe0f2fe);
    const normalGlow = new three.Color(0x0284c7).multiplyScalar(0.6);
    const seedColor = new three.Color(0xc9f879);
    const seedGlow = new three.Color(0x84cc16).multiplyScalar(0.9);
    const scatterColor = new three.Color(0xfde047);
    const scatterGlow = new three.Color(0xf59e0b).multiplyScalar(0.6);
    const pool = new ObjectPool(() => ({ matrix: new three.Matrix4() }), null, capacity);
    const arrows = [];
    const local = new three.Vector3();
    const orientation = new three.Quaternion();
    const minimum = new three.Vector3(-1.7, -1.1, -1.2);
    const maximum = new three.Vector3(1.7, 1.1, 1.2);
    let dirty = false;

    return {
        attach(world, rotation, scatter, seed = false) {
            const arrow = arrows.length === capacity ? arrows.shift() : pool.acquire();
            torso.worldToLocal(local.copy(world)).clamp(minimum, maximum);
            arrow.matrix.compose(local, orientation.setFromEuler(rotation), scale);
            arrow.life = seed ? 0.28 : 2.8;
            arrow.seed = seed;
            arrow.scatter = scatter;
            arrows.push(arrow);
            dirty = true;
        },
        advance(dt) {
            for (let i = arrows.length - 1; i >= 0; i--) {
                const arrow = arrows[i];
                arrow.life -= dt;
                if (arrow.life <= 0) {
                    pool.release(arrow);
                    arrows.splice(i, 1);
                    dirty = true;
                }
            }
        },
        clear() {
            if (!arrows.length) return;
            for (const arrow of arrows) pool.release(arrow);
            arrows.length = 0;
            dirty = true;
        },
        submit() {
            if (!dirty) return;
            batch.begin();
            for (const { matrix, scatter, seed } of arrows) {
                batch.add(
                    matrix,
                    seed ? seedColor : scatter ? scatterColor : normalColor,
                    1,
                    0,
                    seed ? seedGlow : scatter ? scatterGlow : normalGlow,
                );
            }
            batch.end();
            if (batch.mesh.visible) batch.mesh.computeBoundingSphere();
            dirty = false;
        },
    };
}

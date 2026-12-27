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

class ArrowTrailGeometry {
    static upload(attribute, count) {
        attribute.clearUpdateRanges();
        attribute.addUpdateRange(0, count * attribute.itemSize);
        attribute.needsUpdate = true;
    }
    static opacity(echo, owned, scatter) {
        if (echo) return 0.73;
        if (!owned) return 0.28;
        return scatter ? 0.9 : 0.65;
    }
    static createTrailBuffer(THREE, scene) {
        const positions = new THREE.BufferAttribute(
            new Float32Array(ARROW_CAPACITY * 6),
            3,
        ).setUsage(THREE.DynamicDrawUsage);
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
}
class ArrowMeshBatch {
    #matrix;
    #shafts;
    #tips;
    #accents;
    #layers;
    constructor(THREE, scene, makeBox) {
        const zero = new THREE.Matrix4().makeScale(0, 0, 0);
        const matrix = new THREE.Matrix4();
        this.#matrix = matrix;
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
        this.#shafts = shafts;
        const tips = [
            layer('Raid Arrow Tip normal', 0.13, 0.24, 0x7dd3fc, 0x38bdf8, 1, 0.52),
            layer('Raid Arrow Tip scatter', 0.18, 0.24, 0xffffff, 0x38bdf8, 1, 0.52),
        ];
        this.#tips = tips;
        const accents = {
            [SHOT.heavy]: layer(
                'Raid Arrow / heavy amber spear',
                0.19,
                1.76,
                0xffd477,
                0xf6a43c,
                1.38,
            ),
            [SHOT.seed]: layer(
                'Raid Arrow / green seed',
                0.24,
                0.4,
                0xd9ff87,
                0x84cc16,
                1.18,
                0.34,
            ),
            [SHOT.burst]: layer('Raid Arrow / cyan streak', 0.1, 1.34, 0xa3edff, 0x38bdf8, 1.35),
        };
        this.#accents = accents;
        const layers = [...shafts, ...tips, ...Object.values(accents)];
        this.#layers = layers;
    }
    begin() {
        for (const target of this.#layers) target.count = 0;
    }
    add(arrow, family) {
        const accent = this.#accents[family];
        arrow.group.updateMatrix();
        const soul = arrow.shooter.isUserSoul;
        if (accent) {
            this.#addBox(accent, arrow);
            if (family === SHOT.seed) this.#addBox(this.#shafts[soul ? 2 : 0], arrow);
            return;
        }
        const scatter = arrow.isScatter ? 1 : 0;
        this.#addBox(this.#shafts[(soul ? 2 : 0) + scatter], arrow);
        this.#addBox(this.#tips[scatter], arrow);
    }
    submit() {
        for (const { mesh, count } of this.#layers) {
            mesh.count = count;
            mesh.visible = count > 0;
            if (count) ArrowTrailGeometry.upload(mesh.instanceMatrix, count);
        }
    }
    #addBox(target, arrow) {
        this.#matrix.multiplyMatrices(arrow.group.matrix, target.matrix);
        target.mesh.setMatrixAt(target.count++, this.#matrix);
    }
}

class ArrowTrailBatch {
    #THREE;
    #scene;
    #accentTrails;
    #trailWindow;
    #positions;
    #colors;
    #trailGeometry;
    #trails;
    #normalTrail;
    #scatterTrail;
    #soulTrail;
    #cameraProjection;
    #projected;
    #trailRecords;
    #orderedTrails;
    constructor(THREE, scene) {
        this.#THREE = THREE;
        this.#scene = scene;
        const accentTrails = {
            [SHOT.heavy]: new THREE.Color(0xffc76b),
            [SHOT.seed]: new THREE.Color(0xb7ec73),
            [SHOT.burst]: new THREE.Color(0x9eeeff),
        };
        this.#accentTrails = accentTrails;
        const trailWindow = { [SHOT.heavy]: 0.47, [SHOT.seed]: 0.31, [SHOT.burst]: 0.33 };
        this.#trailWindow = trailWindow;
        const { positions, colors, trailGeometry, trails } = ArrowTrailGeometry.createTrailBuffer(
            THREE,
            scene,
        );
        this.#positions = positions;
        this.#colors = colors;
        this.#trailGeometry = trailGeometry;
        this.#trails = trails;
        const normalTrail = new THREE.Color(0x7dd3fc);
        this.#normalTrail = normalTrail;
        const scatterTrail = new THREE.Color(0xfde047);
        this.#scatterTrail = scatterTrail;
        const soulTrail = new THREE.Color(0xc4b5fd);
        this.#soulTrail = soulTrail;
        const cameraProjection = new THREE.Matrix4();
        this.#cameraProjection = cameraProjection;
        const projected = new THREE.Vector3();
        this.#projected = projected;
        const trailRecords = new WeakMap();
        this.#trailRecords = trailRecords;
        const orderedTrails = [];
        this.#orderedTrails = orderedTrails;
    }
    begin(arrows, camera) {
        this.#orderedTrails.length = 0;
        if (arrows.length) {
            this.#cameraProjection.compose(camera.position, camera.quaternion, camera.scale);
            if (camera.parent) this.#cameraProjection.premultiply(camera.parent.matrixWorld);
            this.#cameraProjection
                .invert()
                .premultiply(camera.projectionMatrix)
                .multiply(this.#scene.matrixWorld);
        }
    }
    add(arrow, progress, family) {
        const window = this.#trailWindow[family] ?? TRAIL_WINDOW;
        let record = this.#trailRecords.get(arrow);
        const head = arrow.group.position;
        if (!record) {
            const tail = RaidArrowPath.sample(
                new this.#THREE.Vector3(),
                arrow,
                Math.max(0, progress - window),
            );
            // The independent lines sorted around their first rendered bounds.
            const center = new this.#THREE.Vector3(
                (Math.fround(tail.x) + Math.fround(head.x)) * 0.5,
                (Math.fround(tail.y) + Math.fround(head.y)) * 0.5,
                (Math.fround(tail.z) + Math.fround(head.z)) * 0.5,
            );
            record = { arrow, tail, center, depth: 0, family };
            this.#trailRecords.set(arrow, record);
        } else {
            RaidArrowPath.sample(record.tail, arrow, Math.max(0, progress - window));
        }
        record.depth = this.#projected.copy(record.center).applyMatrix4(this.#cameraProjection).z;
        this.#orderedTrails.push(record);
    }
    submit() {
        const count = this.#orderedTrails.length;
        this.#trails.visible = count > 0;
        if (!count) return;
        this.#orderedTrails.sort((a, b) => b.depth - a.depth || a.arrow.order - b.arrow.order);
        this.#trailGeometry.boundingSphere.center.copy(
            this.#orderedTrails[Math.floor(count / 2)].center,
        );
        this.#trailGeometry.setDrawRange(0, count * 2);
        for (let i = 0; i < count; i++) {
            const { arrow, tail } = this.#orderedTrails[i];
            const head = arrow.group.position;
            const { isUserSoul, isPlayer } = arrow.shooter;
            const echo = ResonanceRules.isResonance(arrow.shot) && arrow.shot !== SHOT.resonance;
            const color =
                this.#accentTrails[this.#orderedTrails[i].family] ??
                (isUserSoul
                    ? this.#soulTrail
                    : arrow.isScatter
                      ? this.#scatterTrail
                      : this.#normalTrail);
            const opacity = ArrowTrailGeometry.opacity(
                echo,
                isPlayer || isUserSoul,
                arrow.isScatter,
            );
            this.#positions.setXYZ(i * 2, tail.x, tail.y, tail.z);
            this.#positions.setXYZ(i * 2 + 1, head.x, head.y, head.z);
            this.#colors.setXYZW(i * 2, color.r, color.g, color.b, opacity);
            this.#colors.setXYZW(i * 2 + 1, color.r, color.g, color.b, opacity);
        }
        ArrowTrailGeometry.upload(this.#positions, count * 2);
        ArrowTrailGeometry.upload(this.#colors, count * 2);
    }
}
export class ArrowPresentation {
    #meshes;
    #trails;
    constructor(THREE, scene, makeBox) {
        const meshes = new ArrowMeshBatch(THREE, scene, makeBox);
        this.#meshes = meshes;
        const trails = new ArrowTrailBatch(THREE, scene);
        this.#trails = trails;
    }
    render(arrows, camera, progressOf, presentedFlight, onArrow) {
        this.#meshes.begin();
        this.#trails.begin(arrows, camera);
        for (const arrow of arrows) {
            onArrow?.(arrow);
            if (!arrow.group.visible || arrow.age < -1e-8) continue;
            const family = ResonanceRules.arrowFamily(arrow);
            this.#meshes.add(arrow, family);
            this.#trails.add(arrow, presentedFlight?.(arrow) ?? progressOf(arrow), family);
        }
        this.#meshes.submit();
        this.#trails.submit();
    }
}

export class EmbeddedArrowBatch {
    #torso;
    #capacity;
    #batch;
    #scale;
    #normalColor;
    #normalGlow;
    #seedColor;
    #seedGlow;
    #scatterColor;
    #scatterGlow;
    #pool;
    #arrows;
    #local;
    #orientation;
    #minimum;
    #maximum;
    #dirty;
    constructor(three, torso, makeBox) {
        this.#torso = torso;
        const capacity = 45;
        this.#capacity = capacity;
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
        this.#batch = batch;
        const scale = template.scale;
        this.#scale = scale;
        template.material.dispose();
        batch.mesh.name = 'Raid Stuck Arrows';
        batch.mesh.castShadow = template.castShadow;
        batch.mesh.receiveShadow = template.receiveShadow;
        batch.mesh.frustumCulled = true;
        torso.add(batch.mesh);
        const normalColor = new three.Color(0xe0f2fe);
        this.#normalColor = normalColor;
        const normalGlow = new three.Color(0x0284c7).multiplyScalar(0.6);
        this.#normalGlow = normalGlow;
        const seedColor = new three.Color(0xc9f879);
        this.#seedColor = seedColor;
        const seedGlow = new three.Color(0x84cc16).multiplyScalar(0.9);
        this.#seedGlow = seedGlow;
        const scatterColor = new three.Color(0xfde047);
        this.#scatterColor = scatterColor;
        const scatterGlow = new three.Color(0xf59e0b).multiplyScalar(0.6);
        this.#scatterGlow = scatterGlow;
        const pool = new ObjectPool(() => ({ matrix: new three.Matrix4() }), null, capacity);
        this.#pool = pool;
        const arrows = [];
        this.#arrows = arrows;
        const local = new three.Vector3();
        this.#local = local;
        const orientation = new three.Quaternion();
        this.#orientation = orientation;
        const minimum = new three.Vector3(-1.7, -1.1, -1.2);
        this.#minimum = minimum;
        const maximum = new three.Vector3(1.7, 1.1, 1.2);
        this.#maximum = maximum;
        let dirty = false;
        this.#dirty = dirty;
    }
    attach(world, rotation, scatter, seed = false) {
        const arrow =
            this.#arrows.length === this.#capacity ? this.#arrows.shift() : this.#pool.acquire();
        this.#torso.worldToLocal(this.#local.copy(world)).clamp(this.#minimum, this.#maximum);
        arrow.matrix.compose(this.#local, this.#orientation.setFromEuler(rotation), this.#scale);
        arrow.life = seed ? 0.28 : 2.8;
        arrow.seed = seed;
        arrow.scatter = scatter;
        this.#arrows.push(arrow);
        this.#dirty = true;
    }
    advance(dt) {
        for (let i = this.#arrows.length - 1; i >= 0; i--) {
            const arrow = this.#arrows[i];
            arrow.life -= dt;
            if (arrow.life <= 0) {
                this.#pool.release(arrow);
                this.#arrows.splice(i, 1);
                this.#dirty = true;
            }
        }
    }
    clear() {
        if (!this.#arrows.length) return;
        for (const arrow of this.#arrows) this.#pool.release(arrow);
        this.#arrows.length = 0;
        this.#dirty = true;
    }
    submit() {
        if (!this.#dirty) return;
        this.#batch.begin();
        for (const { matrix, scatter, seed } of this.#arrows) {
            this.#batch.add(
                matrix,
                seed ? this.#seedColor : scatter ? this.#scatterColor : this.#normalColor,
                1,
                0,
                seed ? this.#seedGlow : scatter ? this.#scatterGlow : this.#normalGlow,
            );
        }
        this.#batch.end();
        if (this.#batch.mesh.visible) this.#batch.mesh.computeBoundingSphere();
        this.#dirty = false;
    }
}

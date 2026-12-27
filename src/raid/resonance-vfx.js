// Both beats use the projectile clock, so they reproduce after a checkpoint
// without queuing one-shot render events or adding effects to simulation state.
import { SHOT } from './simulation/archer-specialties.js';
import { ResonanceRules, RESONANCE } from './simulation/resonance.js';

const palette = {
    [SHOT.heavy]: 0xffcf62,
    [SHOT.seed]: 0xb9fa70,
    [SHOT.burst]: 0x80eaff,
};

export class ResonanceVfx {
    static createRingGeometry(THREE) {
        const shape = new THREE.Shape();
        for (let i = 0; i < 24; i++) {
            const angle = i * (Math.PI / 12);
            const radius = i % 6 === 0 ? 1 : i % 2 === 0 ? 0.62 : 0.35;
            const x = Math.cos(angle) * radius;
            const y = Math.sin(angle) * radius;
            if (i === 0) shape.moveTo(x, y);
            else shape.lineTo(x, y);
        }
        shape.closePath();
        // Outline instead of a filled disk: the boss warning and the unit stay visible.
        const hole = new THREE.Path();
        hole.absarc(0, 0, 0.29, 0, Math.PI * 2, true);
        shape.holes.push(hole);
        return new THREE.ShapeGeometry(shape);
    }

    #capacity = 720;
    #count = 0;
    #layer;
    #transform;
    #color;
    #THREE;
    static createResonanceVfx(THREE, scene) {
        // 30 × six shooters × two local layers with room for the overlapping beats.
        const capacity = 720;
        const createRingGeometry = ResonanceVfx.createRingGeometry;
        const layer = new THREE.InstancedMesh(
            createRingGeometry(THREE),
            new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, depthWrite: false }),
            capacity,
        );
        layer.name = 'Raid Resonance Unit VFX';
        layer.frustumCulled = false;
        layer.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        layer.visible = false;
        scene.add(layer);
        return layer;
    }
    constructor(THREE, scene) {
        this.#THREE = THREE;
        this.#layer = ResonanceVfx.createResonanceVfx(THREE, scene);
        this.#transform = new THREE.Object3D();
        this.#color = new THREE.Color();
    }

    #stamp(position, y, sx, sy, tint, xRot, spin) {
        const transform = this.#transform,
            layer = this.#layer,
            color = this.#color;
        if (this.#count >= this.#capacity) return;
        transform.position.copy(position);
        transform.position.y += y;
        transform.rotation.set(xRot, 0, spin);
        transform.scale.set(sx, sy, 1);
        transform.updateMatrix();
        layer.setMatrixAt(this.#count, transform.matrix);
        layer.setColorAt(this.#count++, color.setHex(tint));
    }

    sample(_resource, draw) {
        const layer = this.#layer,
            THREE = this.#THREE,
            color = this.#color;
        layer.setMatrixAt(0, new THREE.Matrix4().makeScale(0, 0, 0));
        layer.setColorAt(0, color.setHex(0xffffff));
        layer.count = 1;
        layer.visible = true;
        try {
            return draw();
        } finally {
            layer.visible = false;
            layer.count = 0;
        }
    }

    begin() {
        this.#count = 0;
    }
    add(arrow, reduced, local) {
        this.#stampShotEffect(arrow, reduced, local);
    }
    submit() {
        const count = this.#count,
            layer = this.#layer;
        layer.visible = count > 0;
        const previous = layer.count;
        layer.count = count;
        if (!count) return;
        for (const attribute of [layer.instanceMatrix, layer.instanceColor]) {
            attribute.clearUpdateRanges();
            attribute.addUpdateRange(0, Math.max(count, previous) * attribute.itemSize);
            attribute.needsUpdate = true;
        }
    }
    static register(THREE, scene, preload) {
        const resource = new ResonanceVfx(THREE, scene);
        return preload.register('raid-resonance', resource, {
            sample: resource.sample.bind(resource),
        });
    }

    #stampWindup(arrow, reduced, family, tint) {
        if (arrow.shot === SHOT.resonanceEncore || arrow.shooter.hp <= 0) return;
        const windup = Math.max(0, 1 + arrow.age / (RESONANCE.windupMs / 1000));
        const size = reduced ? 2.35 : 3.1 - windup * 0.7;
        const spin = family === SHOT.seed ? 0 : Math.PI / 4;
        const position = arrow.shooter.root.position;
        this.#stamp(position, 0.2, size, size, tint, -Math.PI / 2, spin);
        if (!reduced)
            this.#stamp(position, 1.15 + windup * 0.75, size * 0.52, size * 0.85, tint, 0, spin);
    }

    #stampRelease(arrow, reduced, local, family, tint) {
        if (arrow.age >= 0.135) return;
        const p = arrow.age / 0.135;
        const size = reduced ? 1.7 : 1.55 + 1.28 * p;
        const spread = family === SHOT.heavy ? 1.26 : family === SHOT.burst ? 0.78 : 1;
        this.#stamp(arrow.start, 0, size * spread, size * 0.9, tint, 0, Math.PI / 4);
        if (local && !reduced && p < 0.66)
            this.#stamp(arrow.start, 0.01, size * 0.58, size * 0.55, 0xfff6de, 0, 0);
    }

    #stampShotEffect(arrow, reduced, local) {
        const family = ResonanceRules.arrowFamily(arrow);
        const tint = palette[family];
        if (!tint) return;
        if (!ResonanceRules.isResonance(arrow.shot)) {
            if (local && arrow.age >= 0 && arrow.age < 0.105)
                this.#stamp(arrow.start, 0, 0.42, 0.42, tint, 0, Math.PI / 4);
            return;
        }
        if (arrow.age < 0) this.#stampWindup(arrow, reduced, family, tint);
        else this.#stampRelease(arrow, reduced, local, family, tint);
    }
}
export function createResonanceVfx(THREE, scene, preload) {
    return ResonanceVfx.register(THREE, scene, preload);
}

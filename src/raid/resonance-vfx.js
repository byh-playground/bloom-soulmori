// Both beats use the projectile clock, so they reproduce after a checkpoint
// without queuing one-shot render events or adding effects to simulation state.
import { SHOT } from './archer-specialties.js';
import { arrowFamily, isResonance, RESONANCE } from './resonance.js';

const palette = {
    [SHOT.heavy]: 0xffcf62,
    [SHOT.seed]: 0xb9fa70,
    [SHOT.burst]: 0x80eaff,
};

export function createResonanceVfx(THREE, scene) {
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
    const geometry = new THREE.ShapeGeometry(shape);
    // 30 × six shooters × two local layers with room for the overlapping beats.
    const capacity = 720;
    const layer = new THREE.InstancedMesh(
        geometry,
        new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, depthWrite: false }),
        capacity,
    );
    layer.name = 'Raid Resonance Unit VFX';
    layer.frustumCulled = false;
    layer.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    layer.visible = false;
    scene.add(layer);
    const transform = new THREE.Object3D();
    const color = new THREE.Color();
    let count = 0;

    function stamp(position, y, sx, sy, tint, xRot, spin) {
        if (count >= capacity) return;
        transform.position.copy(position);
        transform.position.y += y;
        transform.rotation.set(xRot, 0, spin);
        transform.scale.set(sx, sy, 1);
        transform.updateMatrix();
        layer.setMatrixAt(count, transform.matrix);
        layer.setColorAt(count++, color.setHex(tint));
    }

    return {
        prime(draw) {
            layer.setMatrixAt(0, new THREE.Matrix4().makeScale(0, 0, 0));
            layer.setColorAt(0, color.setHex(0xffffff));
            layer.count = 1;
            layer.visible = true;
            try {
                draw();
            } finally {
                layer.visible = false;
                layer.count = 0;
            }
        },
        begin() {
            count = 0;
        },
        add(arrow, reduced, local) {
            const ultimate = isResonance(arrow.shot);
            const family = arrowFamily(arrow);
            const tint = palette[family];
            if (!tint) return;
            const { age, shooter } = arrow;
            if (!ultimate) {
                if (local && age >= 0 && age < 0.105)
                    stamp(arrow.start, 0, 0.42, 0.42, tint, 0, Math.PI / 4);
                return;
            }
            const encore = arrow.shot === SHOT.resonanceEncore;
            if (age < 0) {
                if (encore || shooter.hp <= 0) return;
                const windup = Math.max(0, 1 + age / (RESONANCE.windupMs / 1000));
                const size = reduced ? 2.35 : 3.1 - windup * 0.7;
                const spin = family === SHOT.seed ? 0 : Math.PI / 4;
                stamp(shooter.root.position, 0.2, size, size, tint, -Math.PI / 2, spin);
                if (!reduced)
                    stamp(
                        shooter.root.position,
                        1.15 + windup * 0.75,
                        size * 0.52,
                        size * 0.85,
                        tint,
                        0,
                        spin,
                    );
                return;
            }
            if (age >= 0.135) return;
            const p = age / 0.135;
            const size = reduced ? 1.7 : 1.55 + 1.28 * p;
            const spread = family === SHOT.heavy ? 1.26 : family === SHOT.burst ? 0.78 : 1;
            stamp(arrow.start, 0, size * spread, size * 0.9, tint, 0, Math.PI / 4);
            if (local && !reduced && p < 0.66)
                stamp(arrow.start, 0.01, size * 0.58, size * 0.55, 0xfff6de, 0, 0);
        },
        submit() {
            layer.visible = count > 0;
            const previous = layer.count;
            layer.count = count;
            if (!count) return;
            for (const attribute of [layer.instanceMatrix, layer.instanceColor]) {
                attribute.clearUpdateRanges();
                attribute.addUpdateRange(0, Math.max(count, previous) * attribute.itemSize);
                attribute.needsUpdate = true;
            }
        },
    };
}

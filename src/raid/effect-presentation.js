import { InstanceLayer, MeshBatch, OrderedMeshBatch } from '../vendor/gamekit/three-kit.js';

function createEffectTemplates(three, makeBox) {
    const core = makeBox(0.62, 0.62, 0.62, 0xc4b5fd, {
        emissive: 0x8b5cf6,
        emissiveIntensity: 1.5,
        receiveShadow: false,
    });
    const halo = makeBox(0.95, 0.22, 0.95, 0x38bdf8, {
        emissive: 0x0284c7,
        emissiveIntensity: 1.1,
        transparent: true,
        opacity: 0.72,
        castShadow: false,
        receiveShadow: false,
    });
    core.material.name = 'Raid Remnant Core';
    halo.material.name = 'Raid Remnant Halo';
    const ground = {
        shockwave: [new three.RingGeometry(0.35, 0.8, 32), 'Raid Shockwave', true],
        bossDisk: [new three.CircleGeometry(1, 64), 'Raid Impact Disk', false],
        bossRing: [new three.RingGeometry(0.91, 1, 64), 'Raid Impact Ring', false],
    };
    for (const [kind, [geometry, name, depthWrite]] of Object.entries(ground)) {
        ground[kind] = {
            geometry,
            // These flat, consistently wound shapes only contribute one facing at a given camera angle.
            material: new three.MeshBasicMaterial({
                name,
                transparent: true,
                depthWrite,
                side: three.DoubleSide,
                forceSinglePass: true,
            }),
        };
    }

    return { core, halo, ground };
}

function clonePart(template) {
    const mesh = template.clone();
    mesh.name = template.material.name;
    mesh.material = template.material.clone();
    return mesh;
}

// Live batches can grow, replacing their material. Keep one warmed reference
// per variant so the renderer cannot evict its program between effects.
function retainEffectBatches(three, { core, halo, ground }) {
    return [core, halo, ...Object.values(ground)].map((template) => {
        const { geometry, material } = template;
        const layer = new InstanceLayer(three, {
            geometry,
            material,
            capacity: 1,
            instanceEmissive: material.isMeshStandardMaterial,
        });
        layer.material.opacity = 1;
        layer.mesh.castShadow = Boolean(template.castShadow);
        layer.mesh.receiveShadow = Boolean(template.receiveShadow);
        layer.add(new three.Matrix4(), new three.Color(0xffffff), 1);
        layer.end();
        return layer;
    });
}

function primeEffects(three, scene, { core, halo, ground }, retained, effects, draw) {
    const samples = new three.Group();
    const pairs = [];
    const rings = [];
    try {
        // Single draws keep references on the actual template materials.
        samples.add(core, halo, ...retained.map((layer) => layer.mesh));
        for (const { geometry, material } of Object.values(ground))
            samples.add(new three.Mesh(geometry, material));
        // OrderedMeshBatch combines adjacent pairs only. Allocate them in
        // pairs at identical depth to exercise the grouped shader as well.
        for (let i = 0; i < 2; i++) {
            const wisp = effects.makeWisp();
            pairs.push(wisp);
            samples.add(wisp.core, wisp.halo);
        }
        for (const kind of Object.keys(ground)) {
            for (let i = 0; i < 2; i++) {
                const ring = effects.makeGround(kind, 0xffffff, 1);
                rings.push(ring);
                samples.add(ring);
            }
        }
        scene.add(samples);
        return draw();
    } finally {
        samples.removeFromParent();
        samples.clear();
        for (const wisp of pairs) effects.removeWisp({ ...wisp, group: samples });
        for (const ring of rings) effects.removeGround(ring);
    }
}

export function createEffectPresentation(
    three,
    renderer,
    scene,
    makeBox,
    preload,
    sampleCombat = true,
) {
    const opaque = new MeshBatch(three, scene);
    const ordered = new OrderedMeshBatch(three, renderer, scene);
    const templates = createEffectTemplates(three, makeBox);
    const { core, halo, ground } = templates;

    // Keep two registered cores for the instanced path. Reuse them when real
    // souls drop so removing the last wisp doesn't evict the program.
    const spareCores = [];
    const spareHalos = [];
    const spareGround = new Map(Object.keys(ground).map((kind) => [kind, []]));
    const effects = {
        makeWisp() {
            const coreMesh = spareCores.pop() ?? clonePart(core);
            coreMesh.rotation.set(0, 0, 0);
            coreMesh.position.set(0, 0, 0);
            const haloMesh = spareHalos.pop() ?? clonePart(halo);
            haloMesh.rotation.set(0, 0, 0);
            haloMesh.position.set(0, 0, 0);
            opaque.register(coreMesh, { material: core.material });
            ordered.register(haloMesh, halo.material);
            return { core: coreMesh, halo: haloMesh };
        },
        removeWisp(wisp) {
            if (spareCores.length < 2) spareCores.push(wisp.core);
            else {
                opaque.unregister(wisp.core);
                wisp.core.material.dispose();
            }
            ordered.unregister(wisp.halo);
            wisp.group.removeFromParent();
            wisp.core.removeFromParent();
            wisp.halo.removeFromParent();
            if (spareHalos.length < 2) spareHalos.push(wisp.halo);
            else wisp.halo.material.dispose();
        },
        makeGround(kind, color, opacity) {
            const { geometry, material } = ground[kind];
            const mesh = spareGround.get(kind).pop() ?? new three.Mesh(geometry, material.clone());
            mesh.name = material.name;
            mesh.userData.effectKind = kind;
            mesh.position.set(0, 0, 0);
            mesh.rotation.set(0, 0, 0);
            mesh.scale.set(1, 1, 1);
            mesh.material.color.setHex(color);
            mesh.material.opacity = opacity;
            ordered.register(mesh, material);
            return mesh;
        },
        removeGround(mesh) {
            ordered.unregister(mesh);
            mesh.removeFromParent();
            const spares = spareGround.get(mesh.userData.effectKind);
            if (spares && spares.length < 4) spares.push(mesh);
            else mesh.material.dispose();
        },
        prepare(camera) {
            opaque.prepare();
            ordered.prepare(camera);
        },
    };
    let retained;
    return preload.register('raid-effects', effects, {
        sample(resource, draw) {
            if (!sampleCombat) return draw();
            retained ??= retainEffectBatches(three, templates);
            return primeEffects(three, scene, templates, retained, resource, draw);
        },
    });
}

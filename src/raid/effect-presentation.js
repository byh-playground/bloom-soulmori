import { MeshBatch, OrderedMeshBatch } from '../vendor/gamekit/three-kit.js';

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

function primeEffects(three, scene, { core, halo, ground }, effects, draw) {
    const samples = new three.Group();
    const pairs = [];
    const rings = [];
    try {
        // Single draws keep references on the actual template materials.
        samples.add(core, halo);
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
        draw();
    } finally {
        samples.removeFromParent();
        samples.clear();
        for (const wisp of pairs) effects.removeWisp({ ...wisp, group: samples });
        for (const ring of rings) effects.removeGround(ring);
    }
}

export function createEffectPresentation(three, renderer, scene, makeBox) {
    const opaque = new MeshBatch(three, scene);
    const ordered = new OrderedMeshBatch(three, renderer, scene);
    const { core, halo, ground } = createEffectTemplates(three, makeBox);

    // Keep two registered cores for the instanced path. Reuse them when real
    // souls drop so removing the last wisp doesn't evict the program.
    const spareCores = [];
    return {
        prime(draw) {
            primeEffects(three, scene, { core, halo, ground }, this, draw);
        },
        makeWisp() {
            const coreMesh = spareCores.pop() ?? clonePart(core);
            coreMesh.rotation.set(0, 0, 0);
            coreMesh.position.set(0, 0, 0);
            const haloMesh = clonePart(halo);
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
            wisp.halo.material.dispose();
        },
        makeGround(kind, color, opacity) {
            const { geometry, material } = ground[kind];
            const mesh = new three.Mesh(geometry, material.clone());
            mesh.name = material.name;
            mesh.material.color.setHex(color);
            mesh.material.opacity = opacity;
            ordered.register(mesh, material);
            return mesh;
        },
        removeGround(mesh) {
            ordered.unregister(mesh);
            mesh.removeFromParent();
            mesh.material.dispose();
        },
        prepare(camera) {
            opaque.prepare();
            ordered.prepare(camera);
        },
    };
}

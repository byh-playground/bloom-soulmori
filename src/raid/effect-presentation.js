import { MeshBatch, OrderedMeshBatch } from '../vendor/gamekit/three-kit.js';

export function createEffectPresentation(three, renderer, scene, makeBox) {
    const opaque = new MeshBatch(three, scene);
    const ordered = new OrderedMeshBatch(three, renderer, scene);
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

    function clonePart(template) {
        const mesh = template.clone();
        mesh.name = template.material.name;
        mesh.material = template.material.clone();
        return mesh;
    }

    return {
        makeWisp() {
            const coreMesh = clonePart(core);
            const haloMesh = clonePart(halo);
            opaque.register(coreMesh, { material: core.material });
            ordered.register(haloMesh, halo.material);
            return { core: coreMesh, halo: haloMesh };
        },
        removeWisp(wisp) {
            opaque.unregister(wisp.core);
            ordered.unregister(wisp.halo);
            wisp.group.removeFromParent();
            wisp.core.material.dispose();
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

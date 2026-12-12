import { MeshBatch } from '../vendor/gamekit/three-kit.js';

export function createBossPresentation(three, { scene, geometry, createMaterial, inferPack }) {
    const batch = new MeshBatch(three, scene);
    const templates = new Map();
    const partTemplates = new WeakMap();

    return {
        makePart(w, h, d, color, opts = {}) {
            const pack = inferPack(color, opts);
            const roughness = opts.roughness ?? 0.77;
            const metalness = opts.metalness ?? 0.08;
            const key = `${pack}/${roughness}/${metalness}`;
            let template = templates.get(key);
            if (!template) {
                template = createMaterial(pack, { roughness, metalness, aoMapIntensity: 0.84 });
                template.name = `Raid Boss ${key}`;
                templates.set(key, template);
            }
            const material = template.clone();
            material.color.setHex(color);
            material.emissive.setHex(opts.emissive ?? 0);
            material.emissiveIntensity = opts.emissiveIntensity ?? 0;
            partTemplates.set(material, template);
            const part = new three.Mesh(geometry, material);
            part.scale.set(w, h, d);
            part.castShadow = part.receiveShadow = true;
            return part;
        },
        register(root) {
            root.traverse((node) => {
                const material = partTemplates.get(node.material);
                if (material) batch.register(node, { material });
            });
        },
        render: () => batch.prepare(),
        getStats: () => batch.getStats(),
    };
}

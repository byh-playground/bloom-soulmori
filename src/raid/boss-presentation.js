import { MeshBatch } from '../vendor/gamekit/three-kit.js';

export class RaidBossBatch {
    #three;
    #geometry;
    #createMaterial;
    #inferPack;
    #batch;
    #templates;
    #partTemplates;
    constructor(three, { scene, geometry, createMaterial, inferPack }) {
        this.#three = three;
        this.#geometry = geometry;
        this.#createMaterial = createMaterial;
        this.#inferPack = inferPack;
        const batch = new MeshBatch(three, scene);
        this.#batch = batch;
        const templates = new Map();
        this.#templates = templates;
        const partTemplates = new WeakMap();
        this.#partTemplates = partTemplates;
    }
    makePart(w, h, d, color, opts = {}) {
        const pack = this.#inferPack(color, opts);
        const roughness = opts.roughness ?? 0.77;
        const metalness = opts.metalness ?? 0.08;
        const key = `${pack}/${roughness}/${metalness}`;
        let template = this.#templates.get(key);
        if (!template) {
            template = this.#createMaterial(pack, { roughness, metalness, aoMapIntensity: 0.84 });
            template.name = `Raid Boss ${key}`;
            this.#templates.set(key, template);
        }
        const material = template.clone();
        material.color.setHex(color);
        material.emissive.setHex(opts.emissive ?? 0);
        material.emissiveIntensity = opts.emissiveIntensity ?? 0;
        this.#partTemplates.set(material, template);
        const three = this.#three,
            geometry = this.#geometry;
        const part = new three.Mesh(geometry, material);
        part.scale.set(w, h, d);
        part.castShadow = part.receiveShadow = true;
        return part;
    }
    register(root) {
        root.traverse((node) => {
            const material = this.#partTemplates.get(node.material);
            if (material) this.#batch.register(node, { material });
        });
    }
    render() {
        return this.#batch.prepare();
    }
    getStats() {
        return this.#batch.getStats();
    }
}

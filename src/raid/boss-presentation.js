import { InstanceLayer } from '../vendor/gamekit/three-kit.js';

const MAPS = ['map', 'normalMap', 'aoMap', 'roughnessMap', 'metalnessMap'];

function sharesBatch(first, part) {
    const a = first.material;
    const b = part.material;
    return (
        first.geometry === part.geometry &&
        first.castShadow === part.castShadow &&
        first.receiveShadow === part.receiveShadow &&
        a.roughness === b.roughness &&
        a.metalness === b.metalness &&
        a.aoMapIntensity === b.aoMapIntensity &&
        a.normalScale.equals(b.normalScale) &&
        a.side === b.side &&
        MAPS.every((key) => a[key]?.source === b[key]?.source)
    );
}

export function createBossPresentation(three, scene, root) {
    const buckets = [];
    root.traverse((part) => {
        if (!part.isMesh) return;
        const material = part.material;
        if (!material.isMeshStandardMaterial || material.transparent || material.alphaTest) return;
        const bucket = buckets.find((parts) => sharesBatch(parts[0], part));
        if (bucket) bucket.push(part);
        else buckets.push([part]);
    });

    const partLayers = new WeakMap();
    const layers = buckets.map((parts, index) => {
        const model = parts[0];
        const layer = new InstanceLayer(three, {
            geometry: model.geometry,
            capacity: parts.length,
            material: model.material,
            instanceEmissive: true,
        });
        layer.material.opacity = 1;
        layer.mesh.name = `Raid Boss Batch ${index + 1}`;
        layer.mesh.castShadow = model.castShadow;
        layer.mesh.receiveShadow = model.receiveShadow;
        layer.mesh.frustumCulled = true;
        scene.add(layer.mesh);
        for (const part of parts) {
            // The original mesh still owns its pose, visibility and hit-flash material.
            part.layers.disableAll();
            partLayers.set(part, layer);
        }
        return layer;
    });

    const emissive = new three.Color();
    function submit(part) {
        const layer = partLayers.get(part);
        if (!layer || !part.material.visible) return;
        const material = part.material;
        emissive.copy(material.emissive).multiplyScalar(material.emissiveIntensity);
        layer.add(part.matrixWorld, material.color, material.opacity, 0, emissive);
    }

    return () => {
        for (const layer of layers) layer.begin();
        root.traverseVisible(submit);
        for (const layer of layers) {
            layer.end();
            if (layer.mesh.visible) layer.mesh.computeBoundingSphere();
        }
    };
}

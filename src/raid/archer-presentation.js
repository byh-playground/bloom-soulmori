import { InstanceLayer } from '../vendor/gamekit/three-kit.js';

// An archer's fixed rig has 23 box parts. Souls use the same rig without armor trim.
const PARTS_PER_ARCHER = 23;
const OPAQUE_PACKS = ['stone', 'trim', 'wood', 'cloth', 'skin', 'generic', 'emissive'];

export function createArcherPresentation(
    three,
    { scene, geometry, maxArchers, inferPack, createMaterial },
) {
    const layers = new Map();
    const rigs = new WeakMap();
    const transparentParts = [];
    const emissive = new three.Color();

    function addLayer(key, pack, transparent) {
        const material = createMaterial(pack, {
            roughness: 0.77,
            metalness: 0.08,
            aoMapIntensity: 0.84,
            transparent,
        });
        const layer = new InstanceLayer(three, {
            geometry,
            capacity: maxArchers * PARTS_PER_ARCHER,
            material,
            instanceEmissive: true,
        });
        material.dispose();
        layer.mesh.name = `Raid Archer ${key}`;
        layer.mesh.castShadow = !transparent;
        layer.mesh.receiveShadow = true;
        scene.add(layer.mesh);
        layers.set(key, layer);
    }

    for (const pack of OPAQUE_PACKS) addLayer(pack, pack, false);
    addLayer('soul', 'emissive', true);
    const soulBounds = new three.Sphere();
    layers.get('soul').mesh.boundingSphere = soulBounds;

    function submit({ node, layer }) {
        const material = node.material;
        emissive.copy(material.emissive).multiplyScalar(material.emissiveIntensity);
        layer.add(node.matrixWorld, material.color, material.opacity, 0, emissive);
    }

    return {
        makePart(w, h, d, color, opts = {}) {
            // The detached rig keeps its original transforms and per-part hit-flash state.
            const node = new three.Mesh(
                geometry,
                new three.MeshStandardMaterial({
                    color,
                    opacity: opts.opacity ?? 1,
                    emissive: opts.emissive ?? 0,
                    emissiveIntensity: opts.emissiveIntensity ?? 0,
                }),
            );
            node.scale.set(w, h, d);
            node.userData.archerLayer = opts.transparent ? 'soul' : inferPack(color, opts);
            return node;
        },
        register(root) {
            const parts = [];
            root.traverse((node) => {
                if (!node.isMesh) return;
                const layer = layers.get(node.userData.archerLayer);
                if (!layer) throw new Error('Archer part has no render layer');
                parts.push({ node, layer, depth: 0 });
            });
            if (parts.length > PARTS_PER_ARCHER)
                throw new Error('Archer rig exceeds render capacity');
            rigs.set(root, parts);
        },
        render(units, camera) {
            for (const layer of layers.values()) layer.begin();
            transparentParts.length = 0;
            camera.updateWorldMatrix(true, false);
            const view = camera.matrixWorldInverse.elements;
            for (const { root, rig, isUserSoul } of units) {
                if (!root.visible || !rig.visible) continue;
                root.updateMatrixWorld(true);
                for (const part of rigs.get(root)) {
                    if (!part.node.visible || !part.node.parent.visible) continue;
                    if (isUserSoul) {
                        const matrix = part.node.matrixWorld.elements;
                        part.depth =
                            view[2] * matrix[12] + view[6] * matrix[13] + view[10] * matrix[14];
                        transparentParts.push(part);
                    } else {
                        submit(part);
                    }
                }
            }
            // Retain back-to-front ordering within the translucent soul draw.
            transparentParts.sort((a, b) => a.depth - b.depth || a.node.id - b.node.id);
            if (transparentParts.length) {
                const middle = transparentParts[Math.floor(transparentParts.length / 2)].node;
                soulBounds.center.setFromMatrixPosition(middle.matrixWorld);
            }
            for (const part of transparentParts) submit(part);
            for (const layer of layers.values()) layer.end();
        },
    };
}

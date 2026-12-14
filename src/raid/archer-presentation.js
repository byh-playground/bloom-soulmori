import { InstanceLayer } from '../vendor/gamekit/three-kit.js';

// All three outfits and their soul variants use the same fixed box budget.
const PARTS_PER_ARCHER = 24;
const RIG_AFFINE = [0, 1, 2, 4, 5, 6, 8, 9, 10, 12, 13, 14];
// Visibility, the 3x4 affine transform, RGB, emissive RGB, opacity and intensity.
const PART_WORDS = 1 + RIG_AFFINE.length + 8;
const OPAQUE_PACKS = ['stone', 'trim', 'wood', 'cloth', 'skin', 'generic', 'emissive'];

function configurePixelLayer(three, layer, pixelLayer) {
    layer.mesh.layers.enable(pixelLayer.layer);
    layer.shift = new three.InstancedBufferAttribute(new Float32Array(layer.capacity * 3), 3);
    layer.tile = new three.InstancedBufferAttribute(new Float32Array(layer.capacity * 2), 2);
    layer.geometry.setAttribute('actorRasterShift', layer.shift);
    layer.geometry.setAttribute('actorTileCenter', layer.tile);
    // The shadow pass still uses the full live batch and the real transforms.
    layer.mesh.onBeforeRender = () => {
        if (pixelLayer.mode.value < 0) layer.geometry.setDrawRange(0, 0);
    };
    layer.mesh.onAfterRender = () => {
        if (pixelLayer.mode.value < 0) layer.geometry.setDrawRange(0, Infinity);
    };
}
function createArcherLayers(three, { scene, geometry, maxArchers, createMaterial, pixelLayer }) {
    const layers = new Map();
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
            extend: pixelLayer?.batchExtension,
        });
        material.dispose();
        layer.mesh.name = `Raid Archer ${key}`;
        layer.mesh.castShadow = !transparent;
        layer.mesh.receiveShadow = true;
        scene.add(layer.mesh);
        if (pixelLayer) configurePixelLayer(three, layer, pixelLayer);
        layers.set(key, layer);
    }

    for (const pack of OPAQUE_PACKS) addLayer(pack, pack, false);
    addLayer('soul', 'emissive', true);
    return layers;
}

function captureMaterialChange(signature, i, { color, emissive, opacity, emissiveIntensity }) {
    const sameColor =
        signature[i] === color.r && signature[i + 1] === color.g && signature[i + 2] === color.b;
    const sameEmissive =
        signature[i + 3] === emissive.r &&
        signature[i + 4] === emissive.g &&
        signature[i + 5] === emissive.b;
    if (
        sameColor &&
        sameEmissive &&
        signature[i + 6] === opacity &&
        signature[i + 7] === emissiveIntensity
    )
        return false;
    color.toArray(signature, i);
    emissive.toArray(signature, i + 3);
    signature[i + 6] = opacity;
    signature[i + 7] = emissiveIntensity;
    return true;
}

function captureAffineChange(signature, i, a, origin) {
    let changed = false;
    for (const field of RIG_AFFINE) {
        const value = Math.round((a[field] - (field >= 12 ? origin[field] : 0)) * 1000000);
        if (signature[i] !== value) {
            changed = true;
            signature[i] = value;
        }
        i++;
    }
    return changed;
}

function captureRigChanges(root, signature, parts) {
    const origin = root.matrixWorld.elements;
    let changed = false;
    let i = 0;
    for (const { node } of parts) {
        const visible = Number(node.visible && node.parent.visible);
        if (signature[i] !== visible) {
            changed = true;
            signature[i] = visible;
        }
        if (!visible) {
            i += PART_WORDS;
            continue;
        }
        i++;
        if (captureAffineChange(signature, i, node.matrixWorld.elements, origin)) changed = true;
        i += RIG_AFFINE.length;
        if (captureMaterialChange(signature, i, node.material)) changed = true;
        i += 8;
    }
    return changed;
}

function createArcherRenderer(three, layers, rigs) {
    const transparentParts = [];
    const emissive = new three.Color();
    const soulBounds = new three.Sphere();
    layers.get('soul').mesh.boundingSphere = soulBounds;
    function submit({ node, layer }, pixel) {
        const i = layer.count;
        if (pixel && i < layer.capacity) {
            const { x, y, z } = pixel.projected;
            layer.shift.setXYZ(i, x, y, z);
            layer.tile.setXY(i, pixel.tx, pixel.ty);
        }
        const material = node.material;
        emissive.copy(material.emissive).multiplyScalar(material.emissiveIntensity);
        layer.add(node.matrixWorld, material.color, material.opacity, 0, emissive);
    }

    function submitSouls(pixel) {
        transparentParts.sort((a, b) => a.depth - b.depth || a.node.id - b.node.id);
        if (transparentParts.length) {
            const middle = transparentParts[Math.floor(transparentParts.length / 2)].node;
            soulBounds.center.setFromMatrixPosition(middle.matrixWorld);
        }
        for (const part of transparentParts) submit(part, pixel);
        transparentParts.length = 0;
    }

    function submitRig(parts, isUserSoul, pixel, view) {
        for (const part of parts) {
            if (!part.node.visible || !part.node.parent.visible) continue;
            if (isUserSoul) {
                const matrix = part.node.matrixWorld.elements;
                part.depth = view[2] * matrix[12] + view[6] * matrix[13] + view[10] * matrix[14];
                transparentParts.push(part);
            } else {
                submit(part, pixel);
            }
        }
    }
    function submitUnit({ root, rig, isUserSoul }, pixels, shadowsOnly, view) {
        if (!root.visible || !rig.visible) return;
        // Atlas preparation has already updated the matrices. Souls cast
        // no shadow and their color is submitted only for dirty tiles.
        if (shadowsOnly && isUserSoul) return;
        if (!pixels && !shadowsOnly) root.updateMatrixWorld(true);
        const pixel = pixels?.get(root);
        submitRig(rigs.get(root), isUserSoul, pixel, view);
        // Atlas fragments are clipped to one tile. Only parts in that tile can overlap.
        if (pixels && isUserSoul) submitSouls(pixel);
    }
    return function render(units, camera, pixels, shadowsOnly = false) {
        for (const layer of layers.values()) layer.begin();
        transparentParts.length = 0;
        camera.updateWorldMatrix(true, false);
        const view = camera.matrixWorldInverse.elements;
        for (const unit of units) submitUnit(unit, pixels, shadowsOnly, view);
        if (!pixels) submitSouls();
        for (const layer of layers.values()) {
            layer.end();
            if (!pixels || !layer.count) continue;
            for (const attr of [layer.shift, layer.tile]) {
                attr.clearUpdateRanges();
                attr.addUpdateRange(0, layer.count * attr.itemSize);
                attr.needsUpdate = true;
            }
        }
    };
}

export function createArcherPresentation(three, options) {
    const { geometry, inferPack } = options;
    const layers = createArcherLayers(three, options);
    const rigs = new WeakMap();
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
        register({ root }) {
            if (!root) throw Error('아틀라스에는 생성된 액터만 등록할 수 있습니다.');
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
        unregister(root) {
            rigs.delete(root);
        },
        // Store pose relative to the world root; translating the entire rig cannot dirty
        // a slot. Changed material, equipment visibility and hit flash still invalidate it.
        createSignature({ root }) {
            return new Float64Array(rigs.get(root).length * PART_WORDS).fill(NaN);
        },
        changed({ root }, signature) {
            return captureRigChanges(root, signature, rigs.get(root));
        },
        render: createArcherRenderer(three, layers, rigs),
    };
}

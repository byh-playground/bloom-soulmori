import { InstanceLayer } from '../vendor/gamekit/three-kit.js';

// All three outfits and their soul variants use the same fixed box budget.
const PARTS_PER_ARCHER = 24;
const RIG_AFFINE = [0, 1, 2, 4, 5, 6, 8, 9, 10, 12, 13, 14];
// Visibility, the 3x4 affine transform, RGB, emissive RGB, opacity and intensity.
const PART_WORDS = 1 + RIG_AFFINE.length + 8;
const OPAQUE_PACKS = ['stone', 'trim', 'wood', 'cloth', 'skin', 'generic', 'emissive'];

class ArcherRigSignature {
    static material(signature, i, { color, emissive, opacity, emissiveIntensity }) {
        const sameColor =
            signature[i] === color.r &&
            signature[i + 1] === color.g &&
            signature[i + 2] === color.b;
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
    static affine(signature, i, a, origin) {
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
    static capture(root, signature, parts) {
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
            if (ArcherRigSignature.affine(signature, i, node.matrixWorld.elements, origin))
                changed = true;
            i += RIG_AFFINE.length;
            if (ArcherRigSignature.material(signature, i, node.material)) changed = true;
            i += 8;
        }
        return changed;
    }
}
class ArcherPixelLayers {
    static configure(three, layer, pixelLayer) {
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
    static allocate(three, { scene, geometry, maxArchers, createMaterial, pixelLayer }) {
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
            if (pixelLayer) ArcherPixelLayers.configure(three, layer, pixelLayer);
            layers.set(key, layer);
        }

        for (const pack of OPAQUE_PACKS) addLayer(pack, pack, false);
        addLayer('soul', 'emissive', true);
        return layers;
    }
}
class ArcherBatchRenderer {
    #layers;
    #rigs;
    #transparentParts;
    #emissive;
    #soulBounds;
    constructor(three, layers, rigs) {
        this.#layers = layers;
        this.#rigs = rigs;
        const transparentParts = [];
        this.#transparentParts = transparentParts;
        const emissive = new three.Color();
        this.#emissive = emissive;
        const soulBounds = new three.Sphere();
        this.#soulBounds = soulBounds;
        layers.get('soul').mesh.boundingSphere = soulBounds;
    }
    render(units, camera, pixels, shadowsOnly = false) {
        for (const layer of this.#layers.values()) layer.begin();
        this.#transparentParts.length = 0;
        camera.updateWorldMatrix(true, false);
        const view = camera.matrixWorldInverse.elements;
        for (const unit of units) this.#submitUnit(unit, pixels, shadowsOnly, view);
        if (!pixels) this.#submitSouls();
        for (const layer of this.#layers.values()) {
            layer.end();
            if (!pixels || !layer.count) continue;
            for (const attr of [layer.shift, layer.tile]) {
                attr.clearUpdateRanges();
                attr.addUpdateRange(0, layer.count * attr.itemSize);
                attr.needsUpdate = true;
            }
        }
    }
    #submitSouls(pixel) {
        this.#transparentParts.sort((a, b) => a.depth - b.depth || a.node.id - b.node.id);
        if (this.#transparentParts.length) {
            const middle =
                this.#transparentParts[Math.floor(this.#transparentParts.length / 2)].node;
            this.#soulBounds.center.setFromMatrixPosition(middle.matrixWorld);
        }
        for (const part of this.#transparentParts) this.#submit(part, pixel);
        this.#transparentParts.length = 0;
    }
    #submitUnit({ root, rig, isUserSoul }, pixels, shadowsOnly, view) {
        if (!root.visible || !rig.visible) return;
        // Atlas preparation has already updated the matrices. Souls cast
        // no shadow and their color is submitted only for dirty tiles.
        if (shadowsOnly && isUserSoul) return;
        if (!pixels && !shadowsOnly) root.updateMatrixWorld(true);
        const pixel = pixels?.get(root);
        this.#submitRig(this.#rigs.get(root), isUserSoul, pixel, view);
        // Atlas fragments are clipped to one tile. Only parts in that tile can overlap.
        if (pixels && isUserSoul) this.#submitSouls(pixel);
    }
    #submit({ node, layer }, pixel) {
        const i = layer.count;
        if (pixel && i < layer.capacity) {
            const { x, y, z } = pixel.projected;
            layer.shift.setXYZ(i, x, y, z);
            layer.tile.setXY(i, pixel.tx, pixel.ty);
        }
        const material = node.material;
        this.#emissive.copy(material.emissive).multiplyScalar(material.emissiveIntensity);
        layer.add(node.matrixWorld, material.color, material.opacity, 0, this.#emissive);
    }
    #submitRig(parts, isUserSoul, pixel, view) {
        for (const part of parts) {
            if (!part.node.visible || !part.node.parent.visible) continue;
            if (isUserSoul) {
                const matrix = part.node.matrixWorld.elements;
                part.depth = view[2] * matrix[12] + view[6] * matrix[13] + view[10] * matrix[14];
                this.#transparentParts.push(part);
            } else {
                this.#submit(part, pixel);
            }
        }
    }
}

export class ArcherPresentation {
    #renderer;
    render(units, camera, pixels, shadowsOnly) {
        this.#renderer.render(units, camera, pixels, shadowsOnly);
    }
    #three;
    #geometry;
    #inferPack;
    #layers;
    #rigs;
    constructor(three, options) {
        this.#three = three;
        const { geometry, inferPack } = options;
        this.#geometry = geometry;
        this.#inferPack = inferPack;
        const layers = ArcherPixelLayers.allocate(three, options);
        this.#layers = layers;
        const rigs = new WeakMap();
        this.#rigs = rigs;
        this.#renderer = new ArcherBatchRenderer(three, layers, rigs);
    }
    makePart(w, h, d, color, opts = {}) {
        // The detached rig keeps its original transforms and per-part hit-flash state.
        const three = this.#three;
        const geometry = this.#geometry;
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
        node.userData.archerLayer = opts.transparent ? 'soul' : this.#inferPack(color, opts);
        return node;
    }
    register({ root }) {
        if (!root) throw Error('아틀라스에는 생성된 액터만 등록할 수 있습니다.');
        const parts = [];
        root.traverse((node) => {
            if (!node.isMesh) return;
            const layer = this.#layers.get(node.userData.archerLayer);
            if (!layer) throw new Error('Archer part has no render layer');
            parts.push({ node, layer, depth: 0 });
        });
        if (parts.length > PARTS_PER_ARCHER) throw new Error('Archer rig exceeds render capacity');
        this.#rigs.set(root, parts);
    }
    unregister(root) {
        this.#rigs.delete(root);
    }
    createSignature({ root }) {
        return new Float64Array(this.#rigs.get(root).length * PART_WORDS).fill(NaN);
    }
    changed({ root }, signature) {
        return ArcherRigSignature.capture(root, signature, this.#rigs.get(root));
    }
}

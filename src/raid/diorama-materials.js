import { DioramaSampling } from './diorama-art-math.js';

// Artist-authored base channels; all derived textures use the same palette table.
const PBR_PROFILES = {
    terrain: {
        base: [112, 132, 84],
        rough: 232,
        metal: 0,
        ao: 186,
        nx: 138,
        ny: 150,
        nz: 255,
        normalScale: 0.5,
    },
    grass: {
        base: [118, 150, 72],
        rough: 246,
        metal: 0,
        ao: 208,
        nx: 128,
        ny: 158,
        nz: 255,
        normalScale: 0.2,
    },
    leaves: {
        base: [90, 129, 52],
        rough: 236,
        metal: 0,
        ao: 194,
        nx: 142,
        ny: 156,
        nz: 255,
        normalScale: 0.56,
    },
    wood: {
        base: [112, 82, 49],
        rough: 214,
        metal: 6,
        ao: 184,
        nx: 150,
        ny: 128,
        nz: 255,
        normalScale: 0.64,
    },
    stone: {
        base: [138, 141, 134],
        rough: 196,
        metal: 8,
        ao: 176,
        nx: 154,
        ny: 154,
        nz: 255,
        normalScale: 0.72,
    },
    building: {
        base: [183, 145, 96],
        rough: 210,
        metal: 4,
        ao: 184,
        nx: 150,
        ny: 138,
        nz: 255,
        normalScale: 0.6,
    },
    flowers: {
        base: [230, 205, 178],
        rough: 246,
        metal: 0,
        ao: 214,
        nx: 128,
        ny: 150,
        nz: 255,
        normalScale: 0.2,
    },
    cloth: {
        base: [88, 126, 170],
        rough: 222,
        metal: 0,
        ao: 188,
        nx: 135,
        ny: 142,
        nz: 255,
        normalScale: 0.32,
    },
    skin: {
        base: [232, 205, 181],
        rough: 240,
        metal: 0,
        ao: 212,
        nx: 128,
        ny: 132,
        nz: 255,
        normalScale: 0.12,
    },
    trim: {
        base: [194, 158, 84],
        rough: 146,
        metal: 86,
        ao: 190,
        nx: 148,
        ny: 148,
        nz: 255,
        normalScale: 0.42,
    },
    emissive: {
        base: [186, 226, 255],
        rough: 108,
        metal: 24,
        ao: 212,
        nx: 128,
        ny: 128,
        nz: 255,
        normalScale: 0.1,
    },
    generic: {
        base: [160, 160, 160],
        rough: 214,
        metal: 4,
        ao: 188,
        nx: 144,
        ny: 144,
        nz: 255,
        normalScale: 0.44,
    },
};

// Scene startup only. The shared preload rule permits this exact named GPU loader; frame updates never call it.
function makeCanvasTexture(THREE, renderer, size, painter, colorSpace = THREE.NoColorSpace) {
    const cvs = document.createElement('canvas');
    cvs.width = cvs.height = size;
    const ctx = cvs.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    painter(ctx, size);
    const t = new THREE.CanvasTexture(cvs);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.NearestFilter;
    t.minFilter = THREE.NearestMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    t.colorSpace = colorSpace;
    t.needsUpdate = true;
    return t;
}

export class DioramaMaterials {
    #T;
    #sets;
    static #clamp255(v) {
        return Math.max(0, Math.min(255, Math.round(v)));
    }

    static #cloneTexture(base) {
        const t = base.clone();
        t.needsUpdate = true;
        return t;
    }

    static #paintAlbedoPixel(ctx, p, kind, x, y) {
        if (kind === 'grass') {
            const tip = 1 - y / 63;
            const r = DioramaMaterials.#clamp255(p.base[0] + tip * 14);
            const g = DioramaMaterials.#clamp255(p.base[1] + tip * 18);
            const b = DioramaMaterials.#clamp255(p.base[2] + tip * 8);
            ctx.fillStyle = `rgb(${r},${g},${b})`;
            ctx.fillRect(x, y, 1, 1);
            return;
        }
        const i = ((x >> 2) + (y >> 2)) & 1;
        const n = (DioramaSampling.hash(x + 17, y + 37) - 0.5) * 18;
        let r = p.base[0] + (i ? 8 : -8) + n,
            g = p.base[1] + (i ? 6 : -6) + n,
            b = p.base[2] + (i ? 4 : -4) + n;
        if (kind === 'wood' && (x % 8 < 1 || x % 8 > 6)) {
            r -= 18;
            g -= 13;
            b -= 8;
        }
        if ((kind === 'stone' || kind === 'building') && (x % 16 === 0 || y % 16 === 0)) {
            r -= 20;
            g -= 20;
            b -= 20;
        }
        if (kind === 'leaves' && (x + y) % 11 < 2) {
            r += 16;
            g += 20;
            b += 6;
        }
        ctx.fillStyle = `rgb(${DioramaMaterials.#clamp255(r)},${DioramaMaterials.#clamp255(g)},${DioramaMaterials.#clamp255(b)})`;
        ctx.fillRect(x, y, 1, 1);
    }

    static #buildPBRSet(THREE, makeTexture, kind) {
        const p = PBR_PROFILES[kind] || PBR_PROFILES.generic;
        const map = makeTexture(
            64,
            (ctx, size) => {
                for (let y = 0; y < size; y++)
                    for (let x = 0; x < size; x++) {
                        DioramaMaterials.#paintAlbedoPixel(ctx, p, kind, x, y);
                    }
            },
            THREE.SRGBColorSpace,
        );
        const normalMap = makeTexture(64, (ctx, size) => {
            const img = ctx.createImageData(size, size);
            for (let y = 0; y < size; y++)
                for (let x = 0; x < size; x++) {
                    const i = (y * size + x) * 4;
                    const fx = Math.sin(x * 0.55) * 0.5 + Math.sin((x + y) * 0.23) * 0.35;
                    const fy = Math.cos(y * 0.47) * 0.5 + Math.sin((x - y) * 0.21) * 0.35;
                    img.data[i] = DioramaMaterials.#clamp255(p.nx + fx * 28);
                    img.data[i + 1] = DioramaMaterials.#clamp255(p.ny + fy * 28);
                    img.data[i + 2] = p.nz;
                    img.data[i + 3] = 255;
                }
            ctx.putImageData(img, 0, 0);
        });
        const ormMap = makeTexture(64, (ctx, size) => {
            const img = ctx.createImageData(size, size);
            for (let y = 0; y < size; y++)
                for (let x = 0; x < size; x++) {
                    const i = (y * size + x) * 4;
                    const pat = ((x >> 3) + (y >> 3)) & 1;
                    img.data[i] = DioramaMaterials.#clamp255(
                        p.ao + (pat ? 18 : -18) + (DioramaSampling.hash(x + 61, y + 71) - 0.5) * 18,
                    );
                    img.data[i + 1] = DioramaMaterials.#clamp255(
                        p.rough + (DioramaSampling.hash(x + 97, y + 11) - 0.5) * 22,
                    );
                    img.data[i + 2] = DioramaMaterials.#clamp255(p.metal);
                    img.data[i + 3] = 255;
                }
            ctx.putImageData(img, 0, 0);
        });
        if (kind === 'grass') {
            for (const texture of [map, normalMap, ormMap]) {
                texture.magFilter = THREE.LinearFilter;
                texture.minFilter = THREE.LinearMipmapLinearFilter;
            }
        }
        return { map, normalMap, ormMap, normalScale: p.normalScale };
    }

    constructor(THREE, renderer) {
        this.#T = THREE;
        const makeTexture = (size, painter, colorSpace) =>
            makeCanvasTexture(THREE, renderer, size, painter, colorSpace);
        this.#sets = {
            terrain: DioramaMaterials.#buildPBRSet(THREE, makeTexture, 'terrain'),
            grass: DioramaMaterials.#buildPBRSet(THREE, makeTexture, 'grass'),
            leaves: DioramaMaterials.#buildPBRSet(THREE, makeTexture, 'leaves'),
            wood: DioramaMaterials.#buildPBRSet(THREE, makeTexture, 'wood'),
            stone: DioramaMaterials.#buildPBRSet(THREE, makeTexture, 'stone'),
            building: DioramaMaterials.#buildPBRSet(THREE, makeTexture, 'building'),
            flowers: DioramaMaterials.#buildPBRSet(THREE, makeTexture, 'flowers'),
            cloth: DioramaMaterials.#buildPBRSet(THREE, makeTexture, 'cloth'),
            skin: DioramaMaterials.#buildPBRSet(THREE, makeTexture, 'skin'),
            trim: DioramaMaterials.#buildPBRSet(THREE, makeTexture, 'trim'),
            emissive: DioramaMaterials.#buildPBRSet(THREE, makeTexture, 'emissive'),
            generic: DioramaMaterials.#buildPBRSet(THREE, makeTexture, 'generic'),
        };
    }
    createMaterial = (kind = 'generic', opts = {}) => {
        const cloneTexture = DioramaMaterials.#cloneTexture;
        const THREE = this.#T,
            pbrSets = this.#sets;
        const set = pbrSets[kind] || pbrSets.generic;
        const m = new THREE.MeshStandardMaterial({
            color: opts.color ?? 0xffffff,
            vertexColors: !!opts.vertexColors,
            map: opts.map === null ? null : cloneTexture(set.map),
            normalMap: opts.transparent ? null : cloneTexture(set.normalMap),
            aoMap: opts.transparent ? null : cloneTexture(set.ormMap),
            roughnessMap: opts.transparent ? null : cloneTexture(set.ormMap),
            metalnessMap: opts.transparent ? null : cloneTexture(set.ormMap),
            roughness: opts.roughness ?? 0.86,
            metalness: opts.metalness ?? 0.04,
            emissive: opts.emissive ?? 0x000000,
            emissiveIntensity: opts.emissiveIntensity ?? 0,
            transparent: opts.transparent ?? false,
            opacity: opts.opacity ?? 1,
            side: opts.side ?? THREE.FrontSide,
        });
        if (m.normalMap) m.normalScale = new THREE.Vector2(set.normalScale, set.normalScale);
        m.aoMapIntensity = opts.aoMapIntensity ?? 0.78;
        return m;
    };
}

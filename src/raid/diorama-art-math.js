import { ART } from './diorama-style.js';

// Shared deterministic procedural assets. Independent of Three.js and combat RNG.
export class DioramaRandom {
    #state;
    constructor(seed) {
        this.#state = seed >>> 0;
    }
    next = () => {
        this.#state = (this.#state + 0x6d2b79f5) >>> 0;
        let t = Math.imul(this.#state ^ (this.#state >>> 15), 1 | this.#state);
        t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}
export class DioramaSampling {
    static clamp = (v, a, b) => Math.max(a, Math.min(b, v));
    static mix = (a, b, t) => a + (b - a) * t;
    static smooth = (a, b, x) => {
        let t = DioramaSampling.clamp((x - a) / (b - a), 0, 1);
        return t * t * (3 - 2 * t);
    };
    static hash = (x, z) => {
        let a = Math.imul(x, 374761393) + Math.imul(z, 668265263) + ART.seed;
        a = Math.imul(a ^ (a >>> 13), 1274126177);
        return ((a ^ (a >>> 16)) >>> 0) / 4294967295;
    };
    static grainRgba() {
        const texData = new Uint8Array(64 * 64 * 4);
        for (let z = 0; z < 64; z++)
            for (let x = 0; x < 64; x++) {
                const r = DioramaSampling.hash(Math.floor(x / 3) + 312, Math.floor(z / 3) + 91),
                    q = DioramaSampling.hash(x + 822, z + 41);
                const c = Math.floor(
                    ART.texture.grayBase +
                        r * ART.texture.clusterRange +
                        q * ART.texture.detailRange,
                );
                let i = (z * 64 + x) * 4;
                texData.set([c, c, c, 255], i);
            }
        return texData;
    }
    static noise(x, z) {
        let a = Math.floor(x),
            b = Math.floor(z),
            u = DioramaSampling.smooth(0, 1, x - a),
            v = DioramaSampling.smooth(0, 1, z - b);
        return DioramaSampling.mix(
            DioramaSampling.mix(DioramaSampling.hash(a, b), DioramaSampling.hash(a + 1, b), u),
            DioramaSampling.mix(
                DioramaSampling.hash(a, b + 1),
                DioramaSampling.hash(a + 1, b + 1),
                u,
            ),
            v,
        );
    }
    static rgb = (h) => [((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255];
    static lin = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    static linear = (h) => DioramaSampling.rgb(h).map(DioramaSampling.lin);
}

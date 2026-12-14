import { ART } from './diorama-style.js';

// Shared deterministic procedural assets. Independent of Three.js and combat RNG.
function artRng(seed) {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}
const artClamp = (v, a, b) => Math.max(a, Math.min(b, v));
const artMix = (a, b, t) => a + (b - a) * t;
const artSmooth = (a, b, x) => {
    let t = artClamp((x - a) / (b - a), 0, 1);
    return t * t * (3 - 2 * t);
};
const artHash = (x, z) => {
    let a = Math.imul(x, 374761393) + Math.imul(z, 668265263) + ART.seed;
    a = Math.imul(a ^ (a >>> 13), 1274126177);
    return ((a ^ (a >>> 16)) >>> 0) / 4294967295;
};
function artNoise(x, z) {
    let a = Math.floor(x),
        b = Math.floor(z),
        u = artSmooth(0, 1, x - a),
        v = artSmooth(0, 1, z - b);
    return artMix(
        artMix(artHash(a, b), artHash(a + 1, b), u),
        artMix(artHash(a, b + 1), artHash(a + 1, b + 1), u),
        v,
    );
}
const artRGB = (h) => [((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255];
const artLin = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const artLinear = (h) => artRGB(h).map(artLin);

export { artRng, artClamp, artMix, artSmooth, artHash, artNoise, artLinear };

import { warmUp } from '../vendor/gamekit/three-kit.js';
import { createActorPixelLayer } from './actor-pixel-layer.js';

const ART_BASE = {
    id: 'sharp-daylight-diorama-v72',
    seed: 1209,
    characterHeight: 2,
    texelsPerUnit: 32,
    grid: 0.5,
    sky: 0xb9cbd0,
    fog: 0xc8d4cb,
    sun: 0xffedc9,
    sunIntensity: 2.8,
    sunElevation: 35,
    sunAzimuth: 203,
    hemisphere: { sky: 0xd0e4ff, ground: 0xa5bc86, intensity: 2.1 },
    ambient: { color: 0xfff4e4, intensity: 0.7 },
    fill: { color: 0xe0edff, intensity: 0.85 },
    shadow: { desktop: 2048, mobile: 1024, coverage: 52, bias: -0.0002, normalBias: 0.03 },
    texture: { grayBase: 222, clusterRange: 26, detailRange: 7 },
    contactOpacity: 0.09,
    vegetation: { density: 16, windAmplitude: 0.05, windHz: 0.8, flowerRatio: 0.08 },
    water: {
        shallow: 0x519ba3,
        deep: 0x205481,
        absorption: 0.82,
        f0: 0.02,
        roughness: 0.095,
        normalStrength: 0.17,
        speeds: [0.12, 0.23],
    },
    post: {
        pixelHeight: 216,
        exposure: 1.13,
        threshold: 1.65,
        bloom: 0.09,
        bloomRadius: 0.85,
        focusHalf: 8,
        nearRamp: 12,
        farRamp: 30,
        nearBlur: 2.5,
        farBlur: 4,
        contrast: 1.08,
        saturation: 1.025,
        sharpen: 0.035,
        tint: 0.08,
        vignette: 0.035,
    },
    quality: { desktop: { dpr: 1.5, scale: 1 }, mobile: { dpr: 1.25, scale: 1 } },
    views: {
        R1: {
            target: [3.9, 1.5, 1.0],
            distance: 24,
            elevation: 30,
            azimuth: 45,
            fov: 32,
            fogNear: 39,
            fogFar: 125,
        },
        R2: {
            target: [0, 1, -4],
            distance: 49,
            elevation: 32,
            azimuth: 45,
            fov: 32,
            fogNear: 62,
            fogFar: 146,
        },
        R3: {
            target: [-8, 2, -5],
            distance: 30,
            elevation: 30,
            azimuth: 82,
            fov: 32,
            fogNear: 47,
            fogFar: 132,
        },
    },
};
const ART_STYLE =
    typeof location !== 'undefined' && new URLSearchParams(location.search).get('style') === 'soft'
        ? 'soft'
        : 'sharp';
const ART = Object.freeze(
    ART_STYLE === 'soft'
        ? {
              ...ART_BASE,
              id: 'balanced-daylight-diorama-v72',
              sunIntensity: 2.55,
              hemisphere: { ...ART_BASE.hemisphere, intensity: 2.25 },
              fill: { ...ART_BASE.fill, intensity: 0.9 },
              post: {
                  ...ART_BASE.post,
                  exposure: 1.15,
                  threshold: 1.4,
                  bloom: 0.14,
                  bloomRadius: 1.1,
                  focusHalf: 7,
                  nearRamp: 10,
                  farRamp: 26,
                  nearBlur: 4,
                  farBlur: 6,
                  contrast: 1.045,
                  saturation: 1.015,
                  sharpen: 0.02,
                  vignette: 0.045,
              },
              views: Object.fromEntries(
                  Object.entries(ART_BASE.views).map(([k, v]) => [
                      k,
                      { ...v, fogNear: v.fogNear - 6, fogFar: v.fogFar - 13 },
                  ]),
              ),
          }
        : ART_BASE,
);
const ART_RAID_FOG = ART_STYLE === 'soft' ? [82, 145] : [91, 160];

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
const artPal = {
    grass: [0x497139, 0x5f8540, 0x81a64e, 0xabc364],
    leaf: [0x315637, 0x4b763b, 0x6e9c45, 0xa1c356],
    soil: [0x79553b, 0xa5784c, 0xc89c6e],
    stone: [0x47534f, 0x7d8a7f, 0xb0b3a0],
    wood: [0x51392b, 0x876044, 0xc19a68],
    flower: [0xd94f49, 0xd4af4d, 0xce84b0, 0xe7e6ce],
};
function artWorld(kind = 'R4', mobile = false) {
    const raid = kind === 'R4',
        rand = artRng(ART.seed + (raid ? 4 : 1)),
        batches = { grass: [], leaves: [], wood: [], stone: [], flowers: [], building: [] },
        terrain = { p: [], c: [] },
        water = { p: [], uv: [] },
        falls = { p: [], uv: [] },
        dust = [];
    const pick = (a) => a[Math.floor(rand() * a.length)],
        box = (key, x, y, z, w, h, d, c, yaw = 0, rx = 0, rz = 0) =>
            batches[key].push([x, y, z, w, h, d, c, yaw, rx, rz]);
    const riverX = (z) => -1.8 + Math.sin(z * 0.119) * 5.3 + Math.sin(z * 0.056 + 0.6) * 2.5;
    const riverW = (z) => 2.9 + 0.55 * Math.sin(z * 0.14 + 0.5);
    // Flat 44x44 combat island. All added tall geometry is outside the v6 playable bounds.
    const landEdge = (x, z) => Math.max(Math.abs(x), Math.abs(z));
    const pathD = (x, z) => Math.abs(x - (-9 + Math.sin(z * 0.15) * 3.2));
    const waterLevel = (z) => (z < -19 ? 1.5 : z < -16 ? 0.75 : 0);
    function height(x, z) {
        const e = landEdge(x, z);
        if (raid) {
            if (e <= 22) return 0;
            return (
                artSmooth(22, 25, e) *
                (-1.7 + (artNoise(x * 0.07, z * 0.07) - 0.5) * 4.5 + artSmooth(25, 38, e) * 1.4)
            );
        }
        const wd = Math.abs(x - riverX(z)) - riverW(z),
            base = waterLevel(z);
        if (wd < 0) return base - 0.3 - 1.2 * artSmooth(0, 2, -wd);
        return (
            base +
            0.14 +
            artSmooth(0, 5, wd) *
                (0.65 + 2.8 * artNoise(x * 0.07, z * 0.07) + 0.6 * artNoise(x * 0.21, z * 0.21))
        );
    }
    function groundColor(x, z) {
        const e = landEdge(x, z),
            n = artNoise(x * 0.32, z * 0.32),
            cluster = artNoise(x * 0.85, z * 0.85);
        if (raid && e <= 22) {
            const r = Math.hypot(x, z),
                ring = Math.abs(r - 11.4),
                ring2 = Math.abs(r - 4.5);
            const route = Math.min(Math.abs(x), Math.abs(z));
            const stone =
                ring < 1.15 + cluster * 0.35 ||
                ring2 < 0.65 ||
                (route < 1.0 && r > 10) ||
                (r < 3.8 && n > 0.3);
            if (stone) return artPal.stone[Math.floor(artClamp(n * 3, 0, 2.99))];
            const moss = artNoise(x * 0.21 + 11, z * 0.21 - 7);
            if (r > 7.5 && moss > 0.55 + 0.12 * (1 - artSmooth(10, 20, r)))
                return [0x697c43, 0x819052, 0x9a9d65][Math.floor(artClamp(n * 3, 0, 2.99))];
            return [0x827c61, 0x96916b, 0xa6a078, 0xb5ab81][
                Math.floor(artClamp((n * 0.68 + cluster * 0.32) * 4, 0, 3.99))
            ];
        }
        const dist = Math.abs(x - riverX(z)) - riverW(z);
        if (!raid && (dist < 0.9 || pathD(x, z) < 1.15 + 0.25 * cluster))
            return artPal.soil[Math.floor(artClamp(n * 3, 0, 2.99))];
        return artPal.grass[Math.floor(artClamp((n * 0.8 + cluster * 0.2) * 4, 0, 3.99))];
    }
    const area = raid ? 38 : 44,
        step = ART.grid;
    function vertex(x, z, y = height(x, z)) {
        terrain.p.push(x, y, z);
        terrain.c.push(...artLinear(groundColor(x, z)));
    }
    // Smooth elevation but cell-scale palette variation. Vertices at a cell's shared palette, not random per triangle.
    for (let x = -area; x < area; x += step)
        for (let z = -area; z < area; z += step) {
            if (raid && landEdge(x + step / 2, z + step / 2) > 37 + 2 * artNoise(x * 0.2, z * 0.2))
                continue;
            vertex(x, z);
            vertex(x, z + step);
            vertex(x + step, z + step);
            vertex(x, z);
            vertex(x + step, z + step);
            vertex(x + step, z);
        }
    if (raid) {
        // Stone rim outside playable boundary, no added gameplay colliders.
        for (let x = -21; x <= 21; x += 1.4)
            for (const z of [-21.5, 21.5])
                box('stone', x, 0.035, z, 1.32, 0.07, 0.7, pick(artPal.stone));
        for (let z = -20; z <= 20; z += 1.4)
            for (const x of [-21.5, 21.5])
                box('stone', x, 0.035, z, 0.7, 0.07, 1.32, pick(artPal.stone));
        for (let i = 0; i < 64; i++) {
            const a = (i / 64) * Math.PI * 2,
                r = 11.5;
            box(
                'stone',
                Math.cos(a) * r,
                0.028,
                Math.sin(a) * r,
                1.08,
                0.056,
                0.86,
                pick(artPal.stone),
                -a + Math.PI / 2,
            );
        }
        for (let i = 0; i < 24; i++) {
            let a = (i / 24) * Math.PI * 2;
            box(
                'stone',
                Math.cos(a) * 4.6,
                0.026,
                Math.sin(a) * 4.6,
                0.91,
                0.052,
                0.55,
                pick(artPal.stone),
                -a + Math.PI / 2,
            );
        }
    }
    // Jittered-grid scatter; density in selected meadow patches is 16 per m² (desktop).
    const gap = 1 / Math.sqrt(mobile ? 9 : ART.vegetation.density);
    const grassLimit = raid ? 36 : 39;
    for (let x = -grassLimit; x < grassLimit; x += gap)
        for (let z = -grassLimit; z < grassLimit; z += gap) {
            const px = x + rand() * gap,
                pz = z + rand() * gap,
                e = landEdge(px, pz),
                d = Math.abs(px - riverX(pz)) - riverW(pz);
            if (raid) {
                if (e < 20.65 || e > 35.5 || (e < 22 && rand() > 0.12)) continue;
            } else if (d < 0.35 || pathD(px, pz) < 1.6) continue;
            const density = artNoise(px * 0.22, pz * 0.22);
            const focus = raid ? [0, 0] : [ART.views[kind].target[0], ART.views[kind].target[2]];
            const farDist = Math.hypot(px - focus[0], pz - focus[1]);
            const lod = raid
                ? farDist > 34
                    ? 0.38
                    : farDist > 28
                      ? 0.72
                      : 1
                : 1 - 0.66 * artSmooth(kind === 'R2' ? 19 : 13, 36, farDist);
            if (rand() > (0.4 + density * 0.55) * lod) continue;
            const h = 0.2 + rand() * 0.36 + artNoise(px * 0.47, pz * 0.47) * 0.24,
                width = 0.18 + rand() * 0.18;
            const y = height(px, pz),
                c = artPal.grass[Math.min(3, Math.floor(rand() * 4))];
            box('grass', px, y, pz, width, h, width, c, rand() * Math.PI * 2);
            if (artNoise(px * 0.36 + 9, pz * 0.36) > 0.72 && rand() < 0.19) {
                box(
                    'flowers',
                    px,
                    y + h * 0.67,
                    pz,
                    0.11,
                    0.14,
                    0.11,
                    pick(artPal.flower),
                    rand() * 6.28,
                );
            }
        }
    if (raid) {
        for (let x = -19.5; x < 19.5; x += 0.85)
            for (let z = -19.5; z < 19.5; z += 0.85) {
                let px = x + rand() * 0.75,
                    pz = z + rand() * 0.75,
                    r = Math.hypot(px, pz);
                if (
                    r < 8 ||
                    Math.abs(r - 11.5) < 1.5 ||
                    Math.min(Math.abs(px), Math.abs(pz)) < 1.4 ||
                    artNoise(px * 0.21 + 11, pz * 0.21 - 7) < 0.66 ||
                    rand() > 0.42
                )
                    continue;
                box(
                    'grass',
                    px,
                    0,
                    pz,
                    0.16 + rand() * 0.14,
                    0.07 + rand() * 0.09,
                    0.19,
                    pick([0x6b8048, 0x8a9b57, 0x9ca460]),
                    rand() * 6.28,
                );
            }
    }
    // Low-poly branches and voxel clusters with a clear, airy silhouette.
    function tree(x, z, h, autumn = false) {
        const y = height(x, z),
            trunk = 0.32 + h * 0.035,
            wood = rand() > 0.45 ? 0x948b76 : 0x77664a;
        box('wood', x, y + h * 0.33, z, trunk, h * 0.66, trunk, wood, 0, 0, (rand() - 0.5) * 0.09);
        const canopy = autumn ? [0x7c302c, 0xb14e31, 0xd37b38, 0xe5b14b] : artPal.leaf;
        let lobes = 4 + Math.floor(rand() * 3);
        for (let l = 0; l < lobes; l++) {
            const a = l * 2.399963 + rand() * 0.5,
                rad = l === 0 ? 0 : h * (0.15 + rand() * 0.16),
                cx = x + Math.cos(a) * rad,
                cz = z + Math.sin(a) * rad,
                cy = y + h * (0.72 + rand() * 0.16),
                rr = h * (0.23 + rand() * 0.05);
            if (l > 0) {
                const dx = cx - x,
                    dz = cz - z,
                    dy = cy - (y + h * 0.47),
                    len = Math.hypot(dx, dy, dz);
                box(
                    'wood',
                    x + dx / 2,
                    y + h * 0.47 + dy / 2,
                    z + dz / 2,
                    trunk * 0.54,
                    len,
                    trunk * 0.54,
                    wood,
                    Math.atan2(dx, dz),
                    Math.atan2(Math.hypot(dx, dz), dy),
                    0,
                );
            }
            const count = mobile ? 48 : 118;
            for (let j = 0; j < count; j++) {
                const a2 = rand() * 6.283,
                    q = rand() * 2 - 1,
                    rrr = rr * Math.cbrt(rand()),
                    r2 = Math.sqrt(1 - q * q) * rrr;
                const sx = cx + Math.cos(a2) * r2,
                    sy = cy + q * rrr * 0.73,
                    sz = cz + Math.sin(a2) * r2;
                const s = 0.13 + rand() * 0.24;
                box(
                    'leaves',
                    sx,
                    sy,
                    sz,
                    s * (1.25 + rand() * 0.45),
                    s * (0.4 + rand() * 0.3),
                    s * 1.08,
                    pick(canopy),
                    rand() * 6.28,
                    (rand() - 0.5) * 0.65,
                    (rand() - 0.5) * 0.65,
                );
            }
            // larger interior clusters provide canopy volume behind small outer leaves
            for (let j = 0; j < 18; j++) {
                let s = 0.23 + rand() * 0.24;
                box(
                    'leaves',
                    cx + (rand() - 0.5) * rr,
                    cy + (rand() - 0.5) * rr * 0.65,
                    cz + (rand() - 0.5) * rr,
                    s,
                    s * 0.66,
                    s,
                    pick(canopy),
                    rand() * 6.28,
                    (rand() - 0.5) * 0.4,
                    0,
                );
            }
        }
    }
    const trees = raid
        ? [
              [-27, -15],
              [-25, 4],
              [-29, 16],
              [-16, -27],
              [0, -28],
              [17, -26],
              [28, -14],
              [28, 10],
              [-24, 27],
              [15, 29],
          ]
        : [
              [-6.8, 3.7],
              [-9.6, -0.7],
              [14.6, 2.0],
              [12, -9],
              [-15, -12],
              [-20, 4],
              [5, -12],
              [-16, -24],
              [15, -24],
              [-23, -5],
              [20, -5],
              [15, 16],
              [-16, 15],
              [-25, -18],
              [27, -15],
              [-27, 23],
              [25, 20],
              [-8, -28],
              [5, -30],
          ];
    for (let i = 0; i < trees.length; i++) {
        let [x, z] = trees[i];
        if (!raid && Math.abs(x - riverX(z)) < riverW(z) + 1) x += x < riverX(z) ? -3 : 3;
        tree(x, z, 4.2 + rand() * 2.6, i % 7 === 5);
    }
    for (let i = 0; i < (raid ? 100 : 145); i++) {
        let x = (rand() - 0.5) * 65,
            z = (rand() - 0.5) * 65,
            e = landEdge(x, z),
            d = Math.abs(x - riverX(z)) - riverW(z);
        if (raid ? e < 22.2 || e > 34 : d < 0.35 || pathD(x, z) < 1.4) continue;
        let s = 0.22 + rand() * 1.18,
            y = height(x, z);
        box(
            'stone',
            x,
            y + s * 0.28,
            z,
            s,
            s * 0.58,
            s * 0.8,
            pick(artPal.stone),
            rand() * 6.28,
            (rand() - 0.5) * 0.3,
            (rand() - 0.5) * 0.3,
        );
    }
    function ruin(x, z) {
        let y = height(x, z);
        for (let i = 0; i < 3; i++)
            box(
                'stone',
                x,
                y + 0.13 + i * 0.22,
                z,
                5 - i * 0.55,
                0.25,
                3.1 - i * 0.3,
                pick(artPal.stone),
            );
        for (let dx of [-1.8, 1.8]) {
            let h = 3.4 + rand() * 1.6;
            for (let j = 0; j < h / 0.55; j++)
                box(
                    'stone',
                    x + dx,
                    y + 0.7 + j * 0.55,
                    z,
                    0.68,
                    0.54,
                    0.72,
                    pick(artPal.stone),
                    0.04 * (rand() - 0.5),
                );
            box(
                'stone',
                x + dx,
                y + 0.7 + Math.floor(h / 0.55) * 0.55,
                z,
                1.1,
                0.28,
                1.1,
                0xb4b3a0,
            );
        }
        box('stone', x, y + 4.42, z, 4.5, 0.56, 0.9, 0x929481);
        box('stone', x, y + 4.78, z, 4.8, 0.2, 1.15, 0xb4b3a0);
    }
    if (raid) {
        ruin(-25, -22);
        ruin(20, -27);
        ruin(-28, 12);
    } else {
        for (let z = -28; z < 25; z += 0.75) {
            let x = -9 + Math.sin(z * 0.15) * 3.2 + (rand() - 0.5) * 0.8;
            if (Math.abs(x - riverX(z)) > riverW(z) + 1)
                box(
                    'stone',
                    x,
                    height(x, z) + 0.025,
                    z,
                    0.5 + rand() * 0.5,
                    0.05,
                    0.36 + rand() * 0.3,
                    pick(artPal.stone),
                    rand() * 0.7,
                );
        }
        // Small distant village and worn stone ruins, only scenic objects.
        for (const [x, z] of [
            [-15, -24],
            [-20, -29],
            [10, -25],
            [16, -31],
        ]) {
            let y = height(x, z);
            box('building', x, y + 1.25, z, 3.4, 2.5, 2.7, 0xc19a68);
            for (let i = 0; i < 7; i++)
                box('building', x, y + 2.56 + i * 0.19, z, 4.1 - i * 0.49, 0.21, 3.25, 0x674e3d);
            box('building', x, y + 0.78, z + 1.37, 0.55, 1.55, 0.1, 0x51392b);
            box('building', x - 1.0, y + 1.6, z + 1.38, 0.55, 0.55, 0.1, 0xd4af70);
        }
        ruin(-14, -11);
    }
    // water meshes, bank distance is a vertex attribute (not physical refraction).
    function waterVert(out, x, y, z, u, v) {
        out.p.push(x, y, z);
        out.uv.push(u, v);
    }
    if (!raid) {
        for (let z = -41; z < 41; z += 0.5) {
            const z1 = z + 0.5;
            const h = waterLevel(z) + 0.025,
                h1 = waterLevel(z1) + 0.025;
            for (let j = 0; j < 12; j++) {
                let a = j / 12,
                    b = (j + 1) / 12;
                let x0 = riverX(z) + (a * 2 - 1) * riverW(z),
                    x1 = riverX(z) + (b * 2 - 1) * riverW(z),
                    x2 = riverX(z1) + (b * 2 - 1) * riverW(z1),
                    x3 = riverX(z1) + (a * 2 - 1) * riverW(z1);
                if (h === h1) {
                    waterVert(water, x0, h, z, a, z);
                    waterVert(water, x3, h1, z1, a, z1);
                    waterVert(water, x2, h1, z1, b, z1);
                    waterVert(water, x0, h, z, a, z);
                    waterVert(water, x2, h1, z1, b, z1);
                    waterVert(water, x1, h, z, b, z);
                } else {
                    waterVert(falls, x0, h, z, a, 0);
                    waterVert(falls, x3, h1, z1, a, 1);
                    waterVert(falls, x2, h1, z1, b, 1);
                    waterVert(falls, x0, h, z, a, 0);
                    waterVert(falls, x2, h1, z1, b, 1);
                    waterVert(falls, x1, h, z, b, 0);
                }
            }
        }
    } else {
        // Scenic streams below the combat plateau, no water inside arena.
        for (let z = -35; z < 35; z += 0.75)
            for (let j = 0; j < 8; j++) {
                let a = j / 8,
                    b = (j + 1) / 8,
                    x = 26 + Math.sin(z * 0.12) * 1.5,
                    x1 = 26 + Math.sin((z + 0.75) * 0.12) * 1.5;
                let h = -1.35;
                waterVert(water, x + a * 4, h, z, a, z);
                waterVert(water, x1 + a * 4, h, z + 0.75, a, z + 0.75);
                waterVert(water, x1 + b * 4, h, z + 0.75, b, z + 0.75);
                waterVert(water, x + a * 4, h, z, a, z);
                waterVert(water, x1 + b * 4, h, z + 0.75, b, z + 0.75);
                waterVert(water, x + b * 4, h, z, b, z);
            }
    }
    for (let i = 0; i < 80; i++) {
        let x = (rand() - 0.5) * (raid ? 64 : 37),
            z = (rand() - 0.5) * (raid ? 64 : 37);
        dust.push([x, height(x, z) + 0.65 + rand() * 5, z, 0.025 + rand() * 0.055, rand() * 6.28]);
    }
    return { kind, terrain, batches, water, falls, dust };
}

// Three.js r160 adapter. World data is generated by landscape.js.
function buildDiorama(THREE, renderer, scene, data, mobile) {
    const root = new THREE.Group();
    root.name = 'Diorama / ' + data.kind;
    scene.add(root);
    const clock = { value: 0 },
        sunDirection = new THREE.Vector3(
            Math.sin((ART.sunAzimuth * Math.PI) / 180) *
                Math.cos((ART.sunElevation * Math.PI) / 180),
            Math.sin((ART.sunElevation * Math.PI) / 180),
            Math.cos((ART.sunAzimuth * Math.PI) / 180) *
                Math.cos((ART.sunElevation * Math.PI) / 180),
        ).normalize();
    const cube = new THREE.BoxGeometry(1, 1, 1),
        dummy = new THREE.Object3D(),
        color = new THREE.Color();
    if (cube.getAttribute('uv') && !cube.getAttribute('uv2'))
        cube.setAttribute('uv2', cube.getAttribute('uv').clone());
    const texData = new Uint8Array(64 * 64 * 4);
    for (let z = 0; z < 64; z++)
        for (let x = 0; x < 64; x++) {
            const r = artHash(Math.floor(x / 3) + 312, Math.floor(z / 3) + 91),
                q = artHash(x + 822, z + 41);
            const c = Math.floor(
                ART.texture.grayBase + r * ART.texture.clusterRange + q * ART.texture.detailRange,
            );
            let i = (z * 64 + x) * 4;
            texData.set([c, c, c, 255], i);
        }
    const texture = new THREE.DataTexture(texData, 64, 64, THREE.RGBAFormat);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.magFilter = THREE.NearestFilter;
    texture.minFilter = THREE.NearestMipmapLinearFilter;
    texture.generateMipmaps = true;
    texture.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
    texture.needsUpdate = true;
    function applyUv2(geo) {
        const uv = geo.getAttribute('uv');
        if (uv && !geo.getAttribute('uv2')) geo.setAttribute('uv2', uv.clone());
        return geo;
    }
    function clamp255(v) {
        return Math.max(0, Math.min(255, Math.round(v)));
    }
    function makeCanvasTexture(size, painter, colorSpace = THREE.NoColorSpace) {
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
    function cloneTexture(base) {
        const t = base.clone();
        t.needsUpdate = true;
        return t;
    }
    function buildPBRSet(kind) {
        const p = {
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
                normalScale: 0.4,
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
        }[kind] || {
            base: [160, 160, 160],
            rough: 214,
            metal: 4,
            ao: 188,
            nx: 144,
            ny: 144,
            nz: 255,
            normalScale: 0.44,
        };
        const map = makeCanvasTexture(
            64,
            (ctx, size) => {
                for (let y = 0; y < size; y++)
                    for (let x = 0; x < size; x++) {
                        const i = ((x >> 2) + (y >> 2)) & 1;
                        const n = (artHash(x + 17, y + 37) - 0.5) * 18;
                        let r = p.base[0] + (i ? 8 : -8) + n,
                            g = p.base[1] + (i ? 6 : -6) + n,
                            b = p.base[2] + (i ? 4 : -4) + n;
                        if (kind === 'wood' && (x % 8 < 1 || x % 8 > 6)) {
                            r -= 18;
                            g -= 13;
                            b -= 8;
                        }
                        if (
                            (kind === 'stone' || kind === 'building') &&
                            (x % 16 === 0 || y % 16 === 0)
                        ) {
                            r -= 20;
                            g -= 20;
                            b -= 20;
                        }
                        if (kind === 'grass' && y < 20) {
                            r += 10;
                            g += 16;
                            b += 2;
                        }
                        if (kind === 'leaves' && (x + y) % 11 < 2) {
                            r += 16;
                            g += 20;
                            b += 6;
                        }
                        ctx.fillStyle = `rgb(${clamp255(r)},${clamp255(g)},${clamp255(b)})`;
                        ctx.fillRect(x, y, 1, 1);
                    }
            },
            THREE.SRGBColorSpace,
        );
        const normalMap = makeCanvasTexture(64, (ctx, size) => {
            const img = ctx.createImageData(size, size);
            for (let y = 0; y < size; y++)
                for (let x = 0; x < size; x++) {
                    const i = (y * size + x) * 4;
                    const fx = Math.sin(x * 0.55) * 0.5 + Math.sin((x + y) * 0.23) * 0.35;
                    const fy = Math.cos(y * 0.47) * 0.5 + Math.sin((x - y) * 0.21) * 0.35;
                    img.data[i] = clamp255(p.nx + fx * 28);
                    img.data[i + 1] = clamp255(p.ny + fy * 28);
                    img.data[i + 2] = p.nz;
                    img.data[i + 3] = 255;
                }
            ctx.putImageData(img, 0, 0);
        });
        const ormMap = makeCanvasTexture(64, (ctx, size) => {
            const img = ctx.createImageData(size, size);
            for (let y = 0; y < size; y++)
                for (let x = 0; x < size; x++) {
                    const i = (y * size + x) * 4;
                    const pat = ((x >> 3) + (y >> 3)) & 1;
                    img.data[i] = clamp255(
                        p.ao + (pat ? 18 : -18) + (artHash(x + 61, y + 71) - 0.5) * 18,
                    );
                    img.data[i + 1] = clamp255(p.rough + (artHash(x + 97, y + 11) - 0.5) * 22);
                    img.data[i + 2] = clamp255(p.metal);
                    img.data[i + 3] = 255;
                }
            ctx.putImageData(img, 0, 0);
        });
        return { map, normalMap, ormMap, normalScale: p.normalScale };
    }
    const pbrSets = {
        terrain: buildPBRSet('terrain'),
        grass: buildPBRSet('grass'),
        leaves: buildPBRSet('leaves'),
        wood: buildPBRSet('wood'),
        stone: buildPBRSet('stone'),
        building: buildPBRSet('building'),
        flowers: buildPBRSet('flowers'),
        cloth: buildPBRSet('cloth'),
        skin: buildPBRSet('skin'),
        trim: buildPBRSet('trim'),
        emissive: buildPBRSet('emissive'),
        generic: buildPBRSet('generic'),
    };
    function createMaterial(kind = 'generic', opts = {}) {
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
    }
    // One terrain mesh, geometry contains palette colors. UV density 32 texels/world unit.
    const ground = new THREE.BufferGeometry();
    ground.setAttribute('position', new THREE.Float32BufferAttribute(data.terrain.p, 3));
    ground.setAttribute('color', new THREE.Float32BufferAttribute(data.terrain.c, 3));
    const uv = [];
    for (let i = 0; i < data.terrain.p.length; i += 3)
        uv.push(
            (data.terrain.p[i] * ART.texelsPerUnit) / 64,
            (data.terrain.p[i + 2] * ART.texelsPerUnit) / 64,
        );
    ground.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    applyUv2(ground);
    ground.computeVertexNormals();
    let gm = createMaterial('terrain', { vertexColors: true, roughness: 0.96, metalness: 0 });
    gm.vertexColors = true;
    const land = new THREE.Mesh(ground, gm);
    land.receiveShadow = true;
    land.castShadow = true;
    root.add(land);
    // Grass geometry contains five angular 3D blades per clump. Local root at y=0.
    function blades() {
        const pos = [],
            uv = [];
        function tri(a, b, c) {
            pos.push(...a, ...b, ...c);
            uv.push(0, 0, 1, 0, 0.5, 1);
        }
        for (let i = 0; i < 4; i++) {
            const a = i * 2.399963,
                h = [1, 0.75, 0.92, 0.65][i],
                r = i === 0 ? 0 : 0.27,
                cx = Math.cos(a) * r,
                cz = Math.sin(a) * r,
                w = 0.19;
            const dx = Math.cos(a) * w,
                dz = Math.sin(a) * w,
                tx = cx + Math.sin(a) * 0.19,
                tz = cz - Math.cos(a) * 0.19;
            const b = [cx - dx, 0, cz - dz],
                c = [cx + dx, 0, cz + dz],
                m = [cx, h * 0.55, cz],
                top = [tx, h, tz],
                tl = [tx - dx * 0.38, h, tz - dz * 0.38],
                tr = [tx + dx * 0.38, h, tz + dz * 0.38];
            tri(b, c, m);
            tri(b, m, tl);
            tri(m, c, tr);
            tri(m, tr, tl);
            const q = [cx + Math.sin(a) * 0.13, h * 0.35, cz - Math.cos(a) * 0.13];
            tri(b, q, top);
            tri(q, c, top);
        }
        let geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
        applyUv2(geo);
        geo.computeVertexNormals();
        return geo;
    }
    function wind(mat, isGrass) {
        mat.onBeforeCompile = (s) => {
            s.uniforms.artTime = clock;
            s.vertexShader = 'uniform float artTime;\n' + s.vertexShader;
            s.vertexShader = s.vertexShader.replace(
                '#include <begin_vertex>',
                `#include <begin_vertex>
      #ifdef USE_INSTANCING
      vec3 artRoot=instanceMatrix[3].xyz;
      float sway=sin(artTime*${(ART.vegetation.windHz * 6.283185).toFixed(5)}+artRoot.x*.45+artRoot.z*.31)+.25*sin(artTime*1.7+artRoot.z*.65);
      transformed.x+=sway*${isGrass ? '.15*pow(max(position.y,0.0),2.0)' : '.035'};
      transformed.z+=sway*${isGrass ? '.10*pow(max(position.y,0.0),2.0)' : '.02'};
      #endif`,
            );
        };
        mat.customProgramCacheKey = () => (isGrass ? 'art-grass-wind-v71' : 'art-leaf-wind-v71');
    }
    const grassGeo = blades();
    let total = 0;
    for (const [key, items] of Object.entries(data.batches)) {
        if (!items.length) continue;
        let geo = key === 'grass' ? grassGeo : cube;
        let mat = createMaterial(key, {
            roughness:
                key === 'stone'
                    ? 0.92
                    : key === 'wood'
                      ? 0.84
                      : key === 'building'
                        ? 0.88
                        : key === 'flowers'
                          ? 0.96
                          : 0.9,
            metalness: key === 'stone' ? 0.06 : 0.02,
            side: key === 'grass' ? THREE.DoubleSide : THREE.FrontSide,
        });
        if (key === 'grass' || key === 'leaves') wind(mat, key === 'grass');
        const mesh = new THREE.InstancedMesh(geo, mat, items.length);
        mesh.name = 'Art / ' + key;
        mesh.receiveShadow = true;
        mesh.castShadow = key !== 'flowers' && key !== 'grass';
        if (key === 'leaves') {
            const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
            wind(depth, false);
            mesh.customDepthMaterial = depth;
        } // no costly individual grass shadow; ground shade is baked visually.
        for (let i = 0; i < items.length; i++) {
            let [x, y, z, w, h, d, c, yaw, rx, rz] = items[i];
            dummy.position.set(x, y, z);
            dummy.rotation.set(rx, yaw, rz, 'YXZ');
            dummy.scale.set(w, h, d);
            dummy.updateMatrix();
            mesh.setMatrixAt(i, dummy.matrix);
            mesh.setColorAt(i, color.setHex(c));
        }
        mesh.instanceMatrix.needsUpdate = true;
        mesh.instanceColor.needsUpdate = true;
        mesh.computeBoundingSphere();
        root.add(mesh);
        total += items.length;
    }
    // Small static contact shadow disks beneath trees and rocks, batched. No interaction with combat.
    const shadeGeo = new THREE.CircleGeometry(1, 16);
    shadeGeo.rotateX(-Math.PI / 2);
    let trunks = data.batches.wood.filter((p) => p[4] > 2.3);
    let shade = new THREE.InstancedMesh(
        shadeGeo,
        new THREE.MeshBasicMaterial({
            color: 0x25361e,
            transparent: true,
            opacity: ART.contactOpacity,
            depthWrite: false,
            polygonOffset: true,
            polygonOffsetFactor: -1,
        }),
        trunks.length,
    );
    for (let i = 0; i < trunks.length; i++) {
        let p = trunks[i];
        dummy.position.set(p[0], p[1] - p[4] / 2 + 0.015, p[2]);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1.6, 1, 1.6);
        dummy.updateMatrix();
        shade.setMatrixAt(i, dummy.matrix);
    }
    shade.instanceMatrix.needsUpdate = true;
    root.add(shade);
    function waterMesh(source, fall) {
        if (!source.p.length) return;
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(source.p, 3));
        g.setAttribute('uv', new THREE.Float32BufferAttribute(source.uv, 2));
        g.computeVertexNormals();
        let mat = new THREE.ShaderMaterial({
            side: THREE.DoubleSide,
            uniforms: {
                artTime: clock,
                lightDir: { value: sunDirection },
                shallow: { value: new THREE.Color(ART.water.shallow) },
                deep: { value: new THREE.Color(ART.water.deep) },
                sky: { value: new THREE.Color(0xbcd8e8) },
                isFall: { value: fall ? 1 : 0 },
                fogColorArt: { value: scene.fog.color },
                fogNearArt: { value: scene.fog.near },
                fogFarArt: { value: scene.fog.far },
                normalStrength: { value: ART.water.normalStrength },
                absorption: { value: ART.water.absorption },
                waterRoughness: { value: ART.water.roughness },
            },
            vertexShader: `varying vec3 wp; varying vec2 flowUV; varying float viewDepth; void main(){vec4 world=modelMatrix*vec4(position,1.);wp=world.xyz;flowUV=uv;vec4 mv=viewMatrix*world;viewDepth=-mv.z;gl_Position=projectionMatrix*mv;}`,
            fragmentShader: `uniform float artTime;uniform vec3 lightDir,shallow,deep,sky,fogColorArt;uniform float isFall,fogNearArt,fogFarArt,normalStrength,absorption,waterRoughness;varying vec3 wp;varying vec2 flowUV;varying float viewDepth;
    float waterHash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}float waterNoise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(waterHash(i),waterHash(i+vec2(1,0)),f.x),mix(waterHash(i+vec2(0,1)),waterHash(i+vec2(1,1)),f.x),f.y);}void main(){float edge=1.-abs(flowUV.x*2.-1.);float t=artTime;vec2 p=wp.xz;float a=sin(p.x*3.77+p.y*1.3+t*.76+sin(p.y*.42)*1.8),b=sin(p.y*10.68-p.x*2.3-t*2.45+cos(p.x*.7)*1.7),c=cos(p.x*7.2+p.y*5.1+t*1.4);float n1=waterNoise(p*vec2(1.2,2.7)+vec2(t*.19,-t*.26));float n2=waterNoise(p*vec2(2.3,1.3)+vec2(-t*.13,t*.21)+21.);vec3 N=normalize(vec3(normalStrength*(n1*2.-1.+a*.46+c*.18),1.,normalStrength*(n2*2.-1.+b*.56)));vec3 V=normalize(cameraPosition-wp);float F=.02+.98*pow(1.-max(0.,dot(N,V)),5.);float depth=clamp(edge*2.8,0.,2.4);vec3 water=mix(shallow,deep,1.-exp(-depth*absorption));vec3 reflected=mix(sky,vec3(1.0,.83,.56),pow(max(0.,dot(reflect(-V,N),lightDir)),5.));float ndh=max(0.,dot(N,normalize(lightDir+V)));float spec=pow(ndh,clamp(2./(waterRoughness*waterRoughness),64.,240.));float ripple=.5+.5*sin(p.y*18.+p.x*2.8+a*2.7-t*3.);float glint=spec*(.35+.65*smoothstep(.48,.85,ripple));float broad=pow(ndh,38.)*.10;vec3 col=mix(water,reflected,clamp(F+.045,0.,.78))+vec3(1.,.88,.67)*(glint*2.2+broad);col*=.94+.10*n1+.045*b;float foam=(1.-smoothstep(.012,.065,edge)) * smoothstep(.05,.65,sin(p.y*14.+a*3.-t*2.)*.5+.5);col=mix(col,vec3(.92,.96,.91),foam*.64);if(isFall>.5){float streak=.5+.5*sin(flowUV.x*90.+sin(flowUV.y*11.-t*5.)*2.);float flow=.5+.5*sin(flowUV.y*25.-t*8.+streak*2.);col=mix(shallow,vec3(.95,1.05,1.1),.55+streak*.22+flow*.12);}col=mix(col,fogColorArt,smoothstep(fogNearArt,fogFarArt,viewDepth));gl_FragColor=vec4(col,1.);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    }`,
        });
        let mesh = new THREE.Mesh(g, mat);
        mesh.name = fall ? 'Flow sheet' : 'Fresnel river';
        root.add(mesh);
    }
    waterMesh(data.water, false);
    waterMesh(data.falls, true);
    const dustGeo = new THREE.BufferGeometry(),
        points = [],
        sizes = [],
        phases = [];
    for (const d of data.dust) {
        points.push(d[0], d[1], d[2]);
        sizes.push(d[3]);
        phases.push(d[4]);
    }
    dustGeo.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
    dustGeo.setAttribute('size', new THREE.Float32BufferAttribute(sizes, 1));
    dustGeo.setAttribute('phase', new THREE.Float32BufferAttribute(phases, 1));
    const dust = new THREE.Points(
        dustGeo,
        new THREE.ShaderMaterial({
            transparent: true,
            depthWrite: false,
            uniforms: {
                artTime: clock,
                pointScale: { value: Math.min(devicePixelRatio || 1, 1.5) * 700 },
            },
            vertexShader: `attribute float size;attribute float phase;uniform float artTime,pointScale;varying float alpha;void main(){vec3 p=position+vec3(sin(artTime*.39+phase)*.36,sin(artTime*.48+phase)*.21,cos(artTime*.31+phase)*.32);vec4 m=modelViewMatrix*vec4(p,1.);gl_Position=projectionMatrix*m;gl_PointSize=clamp(size*pointScale/max(1.,-m.z),1.5,7.);alpha=.55+.35*sin(phase+artTime*.7);}`,
            fragmentShader: `varying float alpha;void main(){float d=length(gl_PointCoord-.5)*2.;gl_FragColor=vec4(1.0,.89,.56,alpha*(1.-smoothstep(.15,1.,d)));}`,
        }),
    );
    dust.frustumCulled = false;
    root.add(dust);
    return {
        root,
        clock,
        texture,
        sunDirection,
        createMaterial,
        counts: { instances: total, terrainTriangles: data.terrain.p.length / 9 },
        update(t) {
            clock.value = t;
        },
    };
}
// r160: offscreen MSAA is independent of the canvas antialias setting.
function choosePostSamples(renderer, hdr, mobile) {
    if (!renderer.capabilities.isWebGL2) return 0;
    const gl = renderer.getContext(),
        budget = mobile ? 2 : 4;
    const color = Array.from(
        gl.getInternalformatParameter(gl.RENDERBUFFER, hdr ? gl.RGBA16F : gl.RGBA8, gl.SAMPLES) ||
            [],
    );
    const depth = Array.from(
        gl.getInternalformatParameter(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, gl.SAMPLES) || [],
    );
    return Math.max(
        0,
        ...color.filter(
            (n) =>
                n > 1 && n <= budget && n <= renderer.capabilities.maxSamples && depth.includes(n),
        ),
    );
}
function makePixelGrid(THREE, targetHeight) {
    const view = new THREE.OrthographicCamera();
    const anchor = new THREE.Vector3();
    const offset = new THREE.Vector2();
    let zoom = 1;
    let width = 1,
        height = 1,
        insetX = 0,
        insetY = 0,
        scaleX = 1,
        scaleY = 1,
        centerX = 0,
        centerY = 0;

    return {
        offset,
        get zoom() {
            return zoom;
        },
        resize(outputWidth, outputHeight) {
            zoom = Math.max(1, Math.round(outputHeight / targetHeight));
            if (zoom === 1) return [outputWidth, outputHeight];

            // One extra texel on each edge leaves room for the camera phase correction.
            width = Math.ceil(outputWidth / zoom) + 2;
            height = Math.ceil(outputHeight / zoom) + 2;
            const expandedWidth = width * zoom;
            const expandedHeight = height * zoom;
            insetX = Math.floor((expandedWidth - outputWidth) / 2);
            insetY = Math.floor((expandedHeight - outputHeight) / 2);
            scaleX = outputWidth / expandedWidth;
            scaleY = outputHeight / expandedHeight;
            centerX = (2 * insetX + outputWidth) / expandedWidth - 1;
            centerY = (2 * insetY + outputHeight) / expandedHeight - 1;
            return [width, height];
        },
        cameraFor(camera) {
            if (zoom === 1) return camera;
            camera.updateMatrixWorld();
            anchor.set(0, 0, 0).project(camera);
            const texelX = (scaleX * anchor.x + centerX + 1) * width * 0.5;
            const texelY = (scaleY * anchor.y + centerY + 1) * height * 0.5;
            const shiftX = Math.floor(texelX) + 0.5 - texelX;
            const shiftY = Math.floor(texelY) + 0.5 - texelY;

            // Stabilize the world raster at a fixed texel phase, then undo that shift at output-pixel precision.
            view.copy(camera, false);
            const matrix = view.projectionMatrix.elements;
            matrix[0] *= scaleX;
            matrix[5] *= scaleY;
            matrix[12] = matrix[12] * scaleX + centerX + (2 * shiftX) / width;
            matrix[13] = matrix[13] * scaleY + centerY + (2 * shiftY) / height;
            view.projectionMatrixInverse.copy(view.projectionMatrix).invert();
            offset.set(insetX + Math.round(shiftX * zoom), insetY + Math.round(shiftY * zoom));
            return view;
        },
    };
}

function makeDioramaPost(THREE, renderer, mobile, pixelHeight = 0) {
    // All offscreen passes stay linear; tone mapping and sRGB conversion occur only at final display.
    const p = ART.post;
    const hdr = renderer.extensions.has('EXT_color_buffer_float'),
        type = hdr ? THREE.HalfFloatType : THREE.UnsignedByteType;
    const pixelGrid = pixelHeight ? makePixelGrid(THREE, pixelHeight) : null;
    const samples = pixelGrid ? 0 : choosePostSamples(renderer, hdr, mobile);
    const filter = pixelGrid ? THREE.NearestFilter : THREE.LinearFilter;
    const rt = new THREE.WebGLRenderTarget(1, 1, {
        type,
        samples,
        depthBuffer: true,
        minFilter: filter,
        magFilter: filter,
    });
    rt.depthTexture = new THREE.DepthTexture(1, 1, THREE.UnsignedIntType);
    rt.texture.colorSpace = THREE.LinearSRGBColorSpace;
    const bloomA = new THREE.WebGLRenderTarget(1, 1, { type, depthBuffer: false }),
        bloomB = new THREE.WebGLRenderTarget(1, 1, { type, depthBuffer: false });
    const screen = new THREE.Scene(),
        camera2 = new THREE.Camera(),
        plane = new THREE.PlaneGeometry(2, 2),
        vert = `varying vec2 v;void main(){v=uv;gl_Position=vec4(position.xy,0.,1.);}`;
    function pass(uniforms, fragment, toneMapped = false) {
        return new THREE.ShaderMaterial({
            uniforms,
            vertexShader: vert,
            fragmentShader: fragment,
            depthTest: false,
            depthWrite: false,
            toneMapped,
        });
    }
    const extract = pass(
        { src: { value: rt.texture }, threshold: { value: p.threshold } },
        `varying vec2 v;uniform sampler2D src;uniform float threshold;void main(){vec3 c=texture2D(src,v).rgb;float l=dot(c,vec3(.2126,.7152,.0722));float f=smoothstep(threshold-.20,threshold+.25,l)*max(0.,l-threshold+.20)/max(l,.0001);gl_FragColor=vec4(c*f,1.);}`,
    );
    const blur = pass(
        { src: { value: bloomA.texture }, delta: { value: new THREE.Vector2() } },
        `varying vec2 v;uniform sampler2D src;uniform vec2 delta;void main(){vec3 c=texture2D(src,v).rgb*.227027; c+=(texture2D(src,v+delta*1.384615).rgb+texture2D(src,v-delta*1.384615).rgb)*.316216;c+=(texture2D(src,v+delta*3.230769).rgb+texture2D(src,v-delta*3.230769).rgb)*.070270;gl_FragColor=vec4(c,1.);}`,
    );
    const grade = {
        uniforms: {
            contrast: { value: p.contrast },
            saturation: { value: p.saturation },
            tint: { value: p.tint },
            vignette: { value: p.vignette },
        },
        shader: `
            vec3 gradeDiorama(vec3 col, vec2 uv){
                float l=dot(col,vec3(.2126,.7152,.0722));
                col*=mix(vec3(1.),mix(vec3(.94,1.01,1.08),vec3(1.08,1.01,.9),smoothstep(.12,.9,l)),tint);
                l=dot(col,vec3(.2126,.7152,.0722)); col=mix(vec3(l),col,saturation);
                l=max(0.,dot(col,vec3(.2126,.7152,.0722)));
                float gain=1.+(contrast-1.)*smoothstep(.08,.22,l)*(1.-smoothstep(.65,2.,l));
                float graded=max(l*.98,(l-.18)*gain+.18); col*=l>1e-5?graded/l:1.;
                return col*(1.-vignette*smoothstep(.23,.72,length((uv-.5)*vec2(1.,.85))));
            }`,
    };
    const output = pass(
        {
            src: { value: rt.texture },
            depth: { value: rt.depthTexture },
            bloomTex: { value: bloomA.texture },
            resolution: { value: new THREE.Vector2(1, 1) },
            pixelZoom: { value: 1 },
            pixelOffset: { value: pixelGrid?.offset ?? new THREE.Vector2() },
            nearZ: { value: 0.1 },
            farZ: { value: 240 },
            persp: { value: 0 },
            focusZ: { value: 25 },
            dof: { value: 0 },
            bloomAmount: { value: hdr ? p.bloom : 0 },
            ...grade.uniforms,
            sharpen: { value: samples ? p.sharpen : 0 },
            edgeAA: { value: pixelGrid || samples ? 0 : 1 },
        },
        `varying vec2 v;uniform sampler2D src,depth,bloomTex;uniform vec2 resolution,pixelOffset;uniform float pixelZoom,nearZ,farZ,persp,focusZ,dof,bloomAmount,contrast,saturation,sharpen,edgeAA,tint,vignette;
  ${grade.shader}
  vec2 sourceUV(){return pixelZoom>1.? (floor((gl_FragCoord.xy+pixelOffset)/pixelZoom)+.5)/resolution : v;}
  float viewZ(vec2 uv){float d=texture2D(depth,uv).r;return persp>.5?nearZ*farZ/(farZ-d*(farZ-nearZ)):mix(nearZ,farZ,d);}
  float aaLuma(vec3 c){return sqrt(max(0.,dot(c,vec3(.2126,.7152,.0722))));}
  vec3 edgeColor(vec2 uv){
    vec3 center=texture2D(src,uv).rgb;
    if(edgeAA<.5)return center;
    vec2 px=1./resolution;
    vec3 nw=texture2D(src,uv+vec2(-1.,-1.)*px).rgb;
    vec3 ne=texture2D(src,uv+vec2( 1.,-1.)*px).rgb;
    vec3 sw=texture2D(src,uv+vec2(-1., 1.)*px).rgb;
    vec3 se=texture2D(src,uv+vec2( 1., 1.)*px).rgb;
    float m=aaLuma(center),a=aaLuma(nw),b=aaLuma(ne),c=aaLuma(sw),d=aaLuma(se);
    float lo=min(m,min(min(a,b),min(c,d))),hi=max(m,max(max(a,b),max(c,d)));
    if(hi-lo<max(.045,hi*.125))return center;
    vec2 dir=vec2(-((a+b)-(c+d)),(a+c)-(b+d));
    float reduce=max((a+b+c+d)*.03125,.0078125);
    dir=clamp(dir/(min(abs(dir.x),abs(dir.y))+reduce),vec2(-4.),vec2(4.))*px;
    vec3 inner=.5*(texture2D(src,uv-dir/6.).rgb+texture2D(src,uv+dir/6.).rgb);
    vec3 outer=inner*.5+.25*(texture2D(src,uv-dir*.5).rgb+texture2D(src,uv+dir*.5).rgb);
    float y=aaLuma(outer);
    return mix(center,(y<lo||y>hi)?inner:outer,.85);
  }
  void main(){vec2 uv=sourceUV();vec3 col=edgeColor(uv);float z=viewZ(uv),dif=z-focusZ;float coc=clamp((abs(dif)-${p.focusHalf.toFixed(1)})/(dif<0.?${p.nearRamp.toFixed(1)}:${p.farRamp.toFixed(1)}),0.,1.);float radius=dof*coc*(dif<0.?${p.nearBlur.toFixed(1)}:${p.farBlur.toFixed(1)})*resolution.y/1080.;if(radius>.35){vec3 sum=col*2.;float weight=2.;for(int i=0;i<12;i++){float a=float(i)*2.399963;vec2 ofs=vec2(cos(a),sin(a))*sqrt((float(i)+.5)/12.)*radius/resolution;vec2 tap=clamp(uv+ofs,vec2(.001),vec2(.999));float q=viewZ(tap);float w=1.-.8*smoothstep(1.,6.,abs(z-q));sum+=texture2D(src,tap).rgb*w;weight+=w;}col=sum/weight;}// Depth-gated, focus-only detail contrast. Clamp correction to avoid ringing around silhouettes.
  if(radius<.4 && sharpen>0.){vec3 avg=vec3(0.);float wt=0.;for(int j=0;j<4;j++){vec2 axis=j<2?vec2(j==0?1.:-1.,0.):vec2(0.,j==2?1.:-1.);vec2 tap=clamp(uv+axis/resolution,vec2(.001),vec2(.999));float w=1.-smoothstep(.12,.7,abs(viewZ(tap)-z));avg+=texture2D(src,tap).rgb*w;wt+=w;}if(wt>0.){vec3 delta=clamp(col-avg/wt,vec3(-.10),vec3(.10));col=max(vec3(0.),col+delta*sharpen);}}
  gl_FragColor=vec4(gradeDiorama(col + texture2D(bloomTex,uv).rgb*bloomAmount,uv),1.);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`,
        true,
    );
    let quad = new THREE.Mesh(plane, output);
    quad.frustumCulled = false;
    screen.add(quad);
    let outputWidth = 0,
        outputHeight = 0;
    const size = new THREE.Vector2();
    function draw(mat, target) {
        quad.material = mat;
        renderer.setRenderTarget(target);
        renderer.render(screen, camera2);
    }
    let actors;
    const actorConfig = { depth: rt.depthTexture, offset: pixelGrid?.offset };
    return {
        warmUpWorld(scene, camera, enabled) {
            // Use the same tone mapping and output color space as the world pass.
            // The offscreen target is still 1x1 before its first resize.
            warmUp(renderer, scene, camera, { target: enabled ? rt : null });
        },
        configureActors(maxActors, density) {
            if (!pixelGrid) return null;
            actors = createActorPixelLayer(
                THREE,
                renderer,
                maxActors,
                hdr,
                {
                    ...grade,
                    shader: 'uniform float contrast, saturation, tint, vignette;\n' + grade.shader,
                },
                density,
            );
            return actors;
        },
        hdr,
        samples,
        get aaLabel() {
            if (pixelGrid)
                return `${rt.width}×${rt.height} · Nearest ${pixelGrid.zoom}x${actors && pixelGrid.zoom > 1 ? ` · 궁수 ${actors.outputBlock}x` : ''}`;
            return samples ? `MSAA ${samples}x` : 'FXAA fallback';
        },
        render(scene, camera, focus, reference, enabled = true, actorFrame) {
            if (!enabled) {
                actorFrame?.archer.render(actorFrame.units, camera);
                renderer.setRenderTarget(null);
                renderer.render(scene, camera);
                return;
            }
            renderer.getDrawingBufferSize(size);
            if (size.x !== outputWidth || size.y !== outputHeight) {
                outputWidth = size.x;
                outputHeight = size.y;
                const scale = mobile ? ART.quality.mobile.scale : 1;
                const [width, height] = pixelGrid
                    ? pixelGrid.resize(Math.max(1, size.x), Math.max(1, size.y))
                    : [
                          Math.max(1, Math.round(size.x * scale)),
                          Math.max(1, Math.round(size.y * scale)),
                      ];
                rt.setSize(width, height);
                bloomA.setSize(Math.max(1, width >> 2), Math.max(1, height >> 2));
                bloomB.setSize(Math.max(1, width >> 2), Math.max(1, height >> 2));
                output.uniforms.resolution.value.set(width, height);
                output.uniforms.pixelZoom.value = pixelGrid?.zoom ?? 1;
            }
            const rasterCamera = pixelGrid ? pixelGrid.cameraFor(camera) : camera;
            let withActors = false;
            if (actors && actorFrame && pixelGrid.zoom > 1 && camera.isOrthographicCamera) {
                Object.assign(actorConfig, {
                    width: rt.width,
                    height: rt.height,
                    outWidth: outputWidth,
                    outHeight: outputHeight,
                    zoom: pixelGrid.zoom,
                });
                withActors = actors.prepare(
                    actorFrame.units,
                    actorFrame.archer,
                    camera,
                    rasterCamera,
                    actorConfig,
                    actorFrame,
                );
            }
            // Submit full color only on the non-atlas path (including capacity fallback).
            actorFrame?.archer.render(actorFrame.units, camera, undefined, withActors);
            if (withActors) actors.mode.value = -1;
            try {
                renderer.setRenderTarget(rt);
                renderer.render(scene, rasterCamera);
            } finally {
                if (withActors) actors.mode.value = 0;
            }
            if (withActors) actors.render(scene, actorFrame.archer, rasterCamera);
            if (hdr) {
                draw(extract, bloomA);
                blur.uniforms.src.value = bloomA.texture;
                blur.uniforms.delta.value.set(p.bloomRadius / bloomA.width, 0);
                draw(blur, bloomB);
                blur.uniforms.src.value = bloomB.texture;
                blur.uniforms.delta.value.set(0, p.bloomRadius / bloomA.height);
                draw(blur, bloomA);
            }
            camera.updateMatrixWorld();
            output.uniforms.focusZ.value = -focus.clone().applyMatrix4(camera.matrixWorldInverse).z;
            output.uniforms.nearZ.value = camera.near;
            output.uniforms.farZ.value = camera.far;
            output.uniforms.persp.value = camera.isPerspectiveCamera ? 1 : 0;
            output.uniforms.dof.value = reference ? 1 : 0;
            draw(output, null);
            if (withActors) actors.composite();
        },
    };
}

export { ART, ART_STYLE, ART_RAID_FOG, artWorld, buildDiorama, makeDioramaPost };

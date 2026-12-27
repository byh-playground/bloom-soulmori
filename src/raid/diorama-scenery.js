import { ART } from './diorama-style.js';
import { DioramaSampling } from './diorama-art-math.js';
import { artPal, GroundField } from './diorama-terrain.js';

// One scene's deterministic scatter receiver. RNG and geometry writes remain the
// same world-owned ports for the whole landscape, including nested prop passes.
export class SceneryPlacement {
    #ctx;
    constructor(context) {
        this.#ctx = context;
    }
    #arenaRim({ box, pick }) {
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

    #excludesMeadowCell(raid, edge, river, x, z, rand) {
        if (raid) return edge < 20.65 || edge > 35.5 || (edge < 22 && rand() > 0.12);
        return river < 0.35 || GroundField.pathD(x, z) < 1.6;
    }

    #placeMeadowCell({ kind, raid, rand, box, pick, height }, x, z, gap) {
        const px = x + rand() * gap,
            pz = z + rand() * gap,
            e = GroundField.landEdge(px, pz),
            d = Math.abs(px - GroundField.riverX(pz)) - GroundField.riverW(pz);
        if (this.#excludesMeadowCell(raid, e, d, px, pz, rand)) return;
        const density = DioramaSampling.noise(px * 0.22, pz * 0.22);
        const focus = raid ? [0, 0] : [ART.views[kind].target[0], ART.views[kind].target[2]];
        const farDist = Math.hypot(px - focus[0], pz - focus[1]);
        const lod = raid
            ? farDist > 34
                ? 0.38
                : farDist > 28
                  ? 0.72
                  : 1
            : 1 - 0.66 * DioramaSampling.smooth(kind === 'R2' ? 19 : 13, 36, farDist);
        if (rand() > (0.4 + density * 0.55) * lod) return;
        const h = 0.2 + rand() * 0.36 + DioramaSampling.noise(px * 0.47, pz * 0.47) * 0.24,
            width = 0.18 + rand() * 0.18;
        const y = height(px, pz),
            c = artPal.grass[Math.min(3, Math.floor(rand() * 4))];
        box('grass', px, y, pz, width, h, width, c, rand() * Math.PI * 2);
        if (DioramaSampling.noise(px * 0.36 + 9, pz * 0.36) > 0.72 && rand() < 0.19) {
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

    #scatterMeadow({ kind, raid, rand, box, pick, height, mobile }) {
        // Jittered-grid scatter; density in selected meadow patches is 16 per m² (desktop).
        const ctx = { kind, raid, rand, box, pick, height };
        const gap = 1 / Math.sqrt(mobile ? 9 : ART.vegetation.density);
        const grassLimit = raid ? 36 : 39;
        for (let x = -grassLimit; x < grassLimit; x += gap)
            for (let z = -grassLimit; z < grassLimit; z += gap) {
                this.#placeMeadowCell(ctx, x, z, gap);
            }
    }

    #scatterArenaGrass({ rand, box, pick }) {
        for (let x = -19.5; x < 19.5; x += 0.85)
            for (let z = -19.5; z < 19.5; z += 0.85) {
                let px = x + rand() * 0.75,
                    pz = z + rand() * 0.75,
                    r = Math.hypot(px, pz);
                if (
                    r < 8 ||
                    Math.abs(r - 11.5) < 1.5 ||
                    Math.min(Math.abs(px), Math.abs(pz)) < 1.4 ||
                    DioramaSampling.noise(px * 0.21 + 11, pz * 0.21 - 7) < 0.66 ||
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
    #tree({ height, rand, box, pick, mobile }, x, z, h, autumn = false) {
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

    #scatterTrees(ctx) {
        const { raid, rand } = ctx;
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
            if (!raid && Math.abs(x - GroundField.riverX(z)) < GroundField.riverW(z) + 1)
                x += x < GroundField.riverX(z) ? -3 : 3;
            this.#tree(ctx, x, z, 4.2 + rand() * 2.6, i % 7 === 5);
        }
    }

    #scatterRocks({ raid, rand, box, height, pick }) {
        for (let i = 0; i < (raid ? 100 : 145); i++) {
            let x = (rand() - 0.5) * 65,
                z = (rand() - 0.5) * 65,
                e = GroundField.landEdge(x, z),
                d = Math.abs(x - GroundField.riverX(z)) - GroundField.riverW(z);
            if (raid ? e < 22.2 || e > 34 : d < 0.35 || GroundField.pathD(x, z) < 1.4) continue;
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
    }

    #ruin({ height, rand, box, pick }, x, z) {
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

    #addSettlement(ctx) {
        const { raid, rand, box, height, pick } = ctx;
        if (raid) {
            this.#ruin(ctx, -25, -22);
            this.#ruin(ctx, 20, -27);
            this.#ruin(ctx, -28, 12);
        } else {
            for (let z = -28; z < 25; z += 0.75) {
                let x = -9 + Math.sin(z * 0.15) * 3.2 + (rand() - 0.5) * 0.8;
                if (Math.abs(x - GroundField.riverX(z)) > GroundField.riverW(z) + 1)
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
                    box(
                        'building',
                        x,
                        y + 2.56 + i * 0.19,
                        z,
                        4.1 - i * 0.49,
                        0.21,
                        3.25,
                        0x674e3d,
                    );
                box('building', x, y + 0.78, z + 1.37, 0.55, 1.55, 0.1, 0x51392b);
                box('building', x - 1.0, y + 1.6, z + 1.38, 0.55, 0.55, 0.1, 0xd4af70);
            }
            this.#ruin(ctx, -14, -11);
        }
    }

    scatter() {
        const ctx = this.#ctx;
        if (ctx.raid) this.#arenaRim(ctx);
        this.#scatterMeadow(ctx);
        if (ctx.raid) this.#scatterArenaGrass(ctx);
        this.#scatterTrees(ctx);
        this.#scatterRocks(ctx);
        this.#addSettlement(ctx);
    }
}

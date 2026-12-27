import { ART } from './diorama-style.js';
import { DioramaSampling } from './diorama-art-math.js';

export const artPal = {
    grass: [0x497139, 0x5f8540, 0x81a64e, 0xabc364],
    leaf: [0x315637, 0x4b763b, 0x6e9c45, 0xa1c356],
    soil: [0x79553b, 0xa5784c, 0xc89c6e],
    stone: [0x47534f, 0x7d8a7f, 0xb0b3a0],
    wood: [0x51392b, 0x876044, 0xc19a68],
    flower: [0xd94f49, 0xd4af4d, 0xce84b0, 0xe7e6ce],
};
export class GroundField {
    #raid;
    constructor(raid) {
        this.#raid = raid;
    }
    static riverX = (z) => -1.8 + Math.sin(z * 0.119) * 5.3 + Math.sin(z * 0.056 + 0.6) * 2.5;
    static riverW = (z) => 2.9 + 0.55 * Math.sin(z * 0.14 + 0.5);
    // Flat 44x44 combat island. All added tall geometry is outside the v6 playable bounds.
    static landEdge = (x, z) => Math.max(Math.abs(x), Math.abs(z));
    static pathD = (x, z) => Math.abs(x - (-9 + Math.sin(z * 0.15) * 3.2));
    static waterLevel = (z) => (z < -19 ? 1.5 : z < -16 ? 0.75 : 0);

    height = (x, z) => {
        const e = GroundField.landEdge(x, z);
        if (this.#raid) {
            if (e <= 22) return 0;
            return (
                DioramaSampling.smooth(22, 25, e) *
                (-1.7 +
                    (DioramaSampling.noise(x * 0.07, z * 0.07) - 0.5) * 4.5 +
                    DioramaSampling.smooth(25, 38, e) * 1.4)
            );
        }
        const wd = Math.abs(x - GroundField.riverX(z)) - GroundField.riverW(z),
            base = GroundField.waterLevel(z);
        if (wd < 0) return base - 0.3 - 1.2 * DioramaSampling.smooth(0, 2, -wd);
        return (
            base +
            0.14 +
            DioramaSampling.smooth(0, 5, wd) *
                (0.65 +
                    2.8 * DioramaSampling.noise(x * 0.07, z * 0.07) +
                    0.6 * DioramaSampling.noise(x * 0.21, z * 0.21))
        );
    };
    groundColor = (x, z) => {
        const e = GroundField.landEdge(x, z),
            n = DioramaSampling.noise(x * 0.32, z * 0.32),
            cluster = DioramaSampling.noise(x * 0.85, z * 0.85);
        if (this.#raid && e <= 22) {
            const r = Math.hypot(x, z),
                ring = Math.abs(r - 11.4),
                ring2 = Math.abs(r - 4.5);
            const route = Math.min(Math.abs(x), Math.abs(z));
            const stone =
                ring < 1.15 + cluster * 0.35 ||
                ring2 < 0.65 ||
                (route < 1.0 && r > 10) ||
                (r < 3.8 && n > 0.3);
            if (stone) return artPal.stone[Math.floor(DioramaSampling.clamp(n * 3, 0, 2.99))];
            const moss = DioramaSampling.noise(x * 0.21 + 11, z * 0.21 - 7);
            if (r > 7.5 && moss > 0.55 + 0.12 * (1 - DioramaSampling.smooth(10, 20, r)))
                return [0x697c43, 0x819052, 0x9a9d65][
                    Math.floor(DioramaSampling.clamp(n * 3, 0, 2.99))
                ];
            return [0x827c61, 0x96916b, 0xa6a078, 0xb5ab81][
                Math.floor(DioramaSampling.clamp((n * 0.68 + cluster * 0.32) * 4, 0, 3.99))
            ];
        }
        const dist = Math.abs(x - GroundField.riverX(z)) - GroundField.riverW(z);
        if (!this.#raid && (dist < 0.9 || GroundField.pathD(x, z) < 1.15 + 0.25 * cluster))
            return artPal.soil[Math.floor(DioramaSampling.clamp(n * 3, 0, 2.99))];
        return artPal.grass[
            Math.floor(DioramaSampling.clamp((n * 0.8 + cluster * 0.2) * 4, 0, 3.99))
        ];
    };

    tessellate(terrain) {
        const { height, groundColor } = this;
        const area = this.#raid ? 38 : 44,
            step = ART.grid;
        function vertex(x, z, y = height(x, z)) {
            terrain.p.push(x, y, z);
            terrain.c.push(...DioramaSampling.linear(groundColor(x, z)));
        }
        // Smooth elevation but cell-scale palette variation. Vertices at a cell's shared palette, not random per triangle.
        for (let x = -area; x < area; x += step)
            for (let z = -area; z < area; z += step) {
                if (
                    this.#raid &&
                    GroundField.landEdge(x + step / 2, z + step / 2) >
                        37 + 2 * DioramaSampling.noise(x * 0.2, z * 0.2)
                )
                    continue;
                vertex(x, z);
                vertex(x, z + step);
                vertex(x + step, z + step);
                vertex(x, z);
                vertex(x + step, z + step);
                vertex(x + step, z);
            }
    }
}

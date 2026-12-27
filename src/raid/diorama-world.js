import { ART } from './diorama-style.js';
import { DioramaRandom } from './diorama-art-math.js';
import { GroundField } from './diorama-terrain.js';
import { SceneryPlacement } from './diorama-scenery.js';

class WaterMeshData {
    p = [];
    uv = [];
    vertex(x, y, z, u, v) {
        this.p.push(x, y, z);
        this.uv.push(u, v);
    }
    image() {
        return { p: this.p, uv: this.uv };
    }
}
export class DioramaWorld {
    #water = new WaterMeshData();
    #falls = new WaterMeshData();
    #dust = [];
    #riverSurface() {
        const water = this.#water,
            falls = this.#falls;
        for (let z = -41; z < 41; z += 0.5) {
            const z1 = z + 0.5;
            const h = GroundField.waterLevel(z) + 0.025,
                h1 = GroundField.waterLevel(z1) + 0.025;
            for (let j = 0; j < 12; j++) {
                let a = j / 12,
                    b = (j + 1) / 12;
                let x0 = GroundField.riverX(z) + (a * 2 - 1) * GroundField.riverW(z),
                    x1 = GroundField.riverX(z) + (b * 2 - 1) * GroundField.riverW(z),
                    x2 = GroundField.riverX(z1) + (b * 2 - 1) * GroundField.riverW(z1),
                    x3 = GroundField.riverX(z1) + (a * 2 - 1) * GroundField.riverW(z1);
                if (h === h1) {
                    water.vertex(x0, h, z, a, z);
                    water.vertex(x3, h1, z1, a, z1);
                    water.vertex(x2, h1, z1, b, z1);
                    water.vertex(x0, h, z, a, z);
                    water.vertex(x2, h1, z1, b, z1);
                    water.vertex(x1, h, z, b, z);
                } else {
                    falls.vertex(x0, h, z, a, 0);
                    falls.vertex(x3, h1, z1, a, 1);
                    falls.vertex(x2, h1, z1, b, 1);
                    falls.vertex(x0, h, z, a, 0);
                    falls.vertex(x2, h1, z1, b, 1);
                    falls.vertex(x1, h, z, b, 0);
                }
            }
        }
    }

    #arenaStream() {
        const water = this.#water;
        // Scenic streams below the combat plateau, no water inside arena.
        for (let z = -35; z < 35; z += 0.75)
            for (let j = 0; j < 8; j++) {
                let a = j / 8,
                    b = (j + 1) / 8,
                    x = 26 + Math.sin(z * 0.12) * 1.5,
                    x1 = 26 + Math.sin((z + 0.75) * 0.12) * 1.5;
                let h = -1.35;
                water.vertex(x + a * 4, h, z, a, z);
                water.vertex(x1 + a * 4, h, z + 0.75, a, z + 0.75);
                water.vertex(x1 + b * 4, h, z + 0.75, b, z + 0.75);
                water.vertex(x + a * 4, h, z, a, z);
                water.vertex(x1 + b * 4, h, z + 0.75, b, z + 0.75);
                water.vertex(x + b * 4, h, z, b, z);
            }
    }

    #scatterDust({ raid, rand, height }) {
        const dust = this.#dust;
        for (let i = 0; i < 80; i++) {
            let x = (rand() - 0.5) * (raid ? 64 : 37),
                z = (rand() - 0.5) * (raid ? 64 : 37);
            dust.push([
                x,
                height(x, z) + 0.65 + rand() * 5,
                z,
                0.025 + rand() * 0.055,
                rand() * 6.28,
            ]);
        }
    }

    static create(kind = 'R4', mobile = false) {
        return new DioramaWorld().#build(kind, mobile);
    }
    #build(kind, mobile) {
        const raid = kind === 'R4',
            rand = new DioramaRandom(ART.seed + (raid ? 4 : 1)).next,
            batches = { grass: [], leaves: [], wood: [], stone: [], flowers: [], building: [] },
            terrain = { p: [], c: [] };
        const pick = (a) => a[Math.floor(rand() * a.length)],
            box = (key, x, y, z, w, h, d, c, yaw = 0, rx = 0, rz = 0) =>
                batches[key].push([x, y, z, w, h, d, c, yaw, rx, rz]);
        const field = new GroundField(raid);
        field.tessellate(terrain);
        const ctx = { kind, raid, rand, box, pick, height: field.height, mobile };
        new SceneryPlacement(ctx).scatter();
        if (raid) this.#arenaStream();
        else this.#riverSurface();
        this.#scatterDust(ctx);
        return {
            kind,
            terrain,
            batches,
            water: this.#water.image(),
            falls: this.#falls.image(),
            dust: this.#dust,
        };
    }
}

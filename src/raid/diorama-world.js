import { ART } from './diorama-style.js';
import { artRng } from './diorama-art-math.js';
import {
    createGroundField,
    tessellateGround,
    riverX,
    riverW,
    waterLevel,
} from './diorama-terrain.js';
import { scatterSceneProps } from './diorama-scenery.js';

// water meshes, bank distance is a vertex attribute (not physical refraction).
function waterVert(out, x, y, z, u, v) {
    out.p.push(x, y, z);
    out.uv.push(u, v);
}

function riverSurface(water, falls) {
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
}

function arenaStream(water) {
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

function scatterDust(dust, { raid, rand, height }) {
    for (let i = 0; i < 80; i++) {
        let x = (rand() - 0.5) * (raid ? 64 : 37),
            z = (rand() - 0.5) * (raid ? 64 : 37);
        dust.push([x, height(x, z) + 0.65 + rand() * 5, z, 0.025 + rand() * 0.055, rand() * 6.28]);
    }
}

export function artWorld(kind = 'R4', mobile = false) {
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
    const field = createGroundField(raid);
    tessellateGround(terrain, raid, field);
    const ctx = { kind, raid, rand, box, pick, height: field.height, mobile };
    scatterSceneProps(ctx);
    if (raid) arenaStream(water);
    else riverSurface(water, falls);
    scatterDust(dust, ctx);
    return { kind, terrain, batches, water, falls, dust };
}

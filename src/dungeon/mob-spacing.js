import { MOB_EDGE } from './mob-rules.js';

const SEPARATION_PASSES = 4;
const clamp = (n, min, max) => Math.min(max, Math.max(min, n));

function spaceAlong(p, x, z) {
    const alongX = x === 0 ? Infinity : ((x > 0 ? MOB_EDGE : -MOB_EDGE) - p.x) / x;
    const alongZ = z === 0 ? Infinity : ((z > 0 ? MOB_EDGE : -MOB_EDGE) - p.z) / z;
    return Math.max(0, Math.min(alongX, alongZ));
}

function freeCornerTangent(p, q, dx, dz, overlap, fixedB) {
    // Two nearby bodies can be pinned orthogonally at a corner.
    const free = fixedB ? p : q;
    const offset = overlap / 2;
    if (Math.abs(dx) >= Math.abs(dz))
        free.z = clamp(free.z + (free.z > 0 ? -offset : offset), -MOB_EDGE, MOB_EDGE);
    else free.x = clamp(free.x + (free.x > 0 ? -offset : offset), -MOB_EDGE, MOB_EDGE);
}

function pushPair(a, b, fixedA, fixedB) {
    const p = a.root.position;
    const q = b.root.position;
    const target = a.spec.bodyRadius + b.spec.bodyRadius;
    let dx = q.x - p.x;
    let dz = q.z - p.z;
    const length2 = dx * dx + dz * dz;
    if (length2 >= (target - 1e-5) ** 2) return false;
    const length = Math.sqrt(length2);
    if (length > 1e-6) {
        dx /= length;
        dz /= length;
    } else if ((a.id + b.id) % 2) {
        dx = p.x >= 0 ? -1 : 1;
        dz = 0;
    } else {
        dx = 0;
        dz = p.z >= 0 ? -1 : 1;
    }
    const overlap = target - length;
    const roomA = fixedA ? 0 : spaceAlong(p, -dx, -dz);
    const roomB = fixedB ? 0 : spaceAlong(q, dx, dz);
    // At a wall, use the free body’s remaining space rather than clamping half away.
    const awayA = Math.min(roomA, Math.max(overlap / 2, overlap - roomB));
    const awayB = Math.min(roomB, overlap - awayA);
    if (awayA + awayB <= 1e-6) freeCornerTangent(p, q, dx, dz, overlap, fixedB);
    else {
        p.x -= dx * awayA;
        p.z -= dz * awayA;
        q.x += dx * awayB;
        q.z += dz * awayB;
    }
    return true;
}

function separatePass(solid, fixed) {
    let moved = false;
    for (let i = 0; i < solid.length; i++) {
        const a = solid[i];
        if (a.hp <= 0) continue;
        for (let j = i + 1; j < solid.length; j++) {
            const b = solid[j];
            if (b.hp <= 0 || (fixed[i] && fixed[j])) continue;
            if (pushPair(a, b, fixed[i], fixed[j])) moved = true;
        }
    }
    return moved;
}

// Never move two locked casts apart or change sweep/telegraph coordinates.
export function separateDungeonMobs(solid, fixed) {
    for (let pass = 0; pass < SEPARATION_PASSES; pass++) {
        if (!separatePass(solid, fixed)) break;
    }
}

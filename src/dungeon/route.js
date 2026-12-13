import { statelessRandom } from '../vendor/gamekit/deterministic.js';

export const BOSS_DEPTH = 4;
export const ROOM_EDGE = 18;
export const ENTRY = 2;
export const SIDES = Object.freeze([
    [0, -1],
    [1, 0],
    [0, 1],
    [-1, 0],
]);
const ROOMS = [
    [['boar', 'boar', 'boar']],
    [
        ['boar', 'mushroom', 'root'],
        ['mushroom', 'boar', 'mushroom'],
        ['root', 'boar', 'root'],
    ],
    [
        ['beetle', 'lantern', 'mushroom'],
        ['lantern', 'root', 'beetle', 'boar'],
        ['beetle', 'mushroom', 'lantern', 'root'],
    ],
];

export function createDungeonRoute(seed) {
    let depth = 1;
    let entry = ENTRY;
    let route = 37;
    return {
        get depth() {
            return depth;
        },
        get entry() {
            return entry;
        },
        get boss() {
            return depth === BOSS_DEPTH;
        },
        encounter() {
            const pool = ROOMS[depth - 1];
            if (!pool) return [];
            return pool[statelessRandom(seed, route * 8 + depth) % pool.length];
        },
        crossing(position, open) {
            if (!open || depth === BOSS_DEPTH) return -1;
            return SIDES.findIndex(
                ([x, z], side) =>
                    side !== entry &&
                    x * position.x + z * position.z >= ROOM_EDGE - 1.1 &&
                    Math.abs(x * position.z - z * position.x) <= 2.25,
            );
        },
        enter(side) {
            if (!SIDES[side] || side === entry || depth === BOSS_DEPTH) return false;
            route = route * 5 + side + 1;
            depth++;
            entry = (side + 2) % 4;
            return true;
        },
    };
}

import { statelessRandom } from '../../vendor/gamekit/deterministic.js';

export const BOSS_DEPTH = 6;
export const MAX_DUNGEON_MOBS = 5;
const REINFORCEMENTS_PER_ROOM = 3;
export const MAX_DUNGEON_ROSTER = MAX_DUNGEON_MOBS + (BOSS_DEPTH - 2) * REINFORCEMENTS_PER_ROOM;
const TRAP_ROOM_SALT = 0x07fa53c9;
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
    [
        ['root', 'lantern', 'beetle', 'mushroom', 'boar'],
        ['beetle', 'boar', 'root', 'lantern', 'boar'],
    ],
    [
        ['beetle', 'lantern', 'mushroom', 'beetle', 'root'],
        ['lantern', 'beetle', 'boar', 'mushroom', 'root'],
    ],
];

export function createDungeonRoute(initialSeed) {
    let seed = initialSeed;
    let path = [];
    let entry = ENTRY;
    let route = 37;
    const depth = () => 1 + path.length;

    return {
        get key() {
            return route;
        },
        get depth() {
            return depth();
        },
        get entry() {
            return entry;
        },
        get trap() {
            return depth() === 2 + (statelessRandom(seed, TRAP_ROOM_SALT) % 3);
        },
        get boss() {
            return depth() === BOSS_DEPTH;
        },
        encounter() {
            if (this.trap) return ['root'];
            const pool = ROOMS[depth() - 1];
            if (!pool) return [];
            const mix = pool[statelessRandom(seed, route * 8 + depth()) % pool.length];
            const total = MAX_DUNGEON_MOBS + (depth() - 1) * REINFORCEMENTS_PER_ROOM;
            return Array.from({ length: total }, (_, i) => mix[i % mix.length]);
        },
        crossing(position, open) {
            if (!open || depth() === BOSS_DEPTH) return -1;
            return SIDES.findIndex(
                ([x, z], side) =>
                    side !== entry &&
                    x * position.x + z * position.z >= ROOM_EDGE - 1.1 &&
                    Math.abs(x * position.z - z * position.x) <= 2.25,
            );
        },
        enter(side) {
            if (!Number.isInteger(side) || !SIDES[side] || side === entry || depth() === BOSS_DEPTH)
                return false;
            route = route * 5 + side + 1;
            path.push(side);
            entry = (side + 2) % 4;
            return true;
        },
        snapshot() {
            return { seed, path: path.slice() };
        },
        restore(next) {
            if (
                !Number.isSafeInteger(next?.seed) ||
                next.seed < 0 ||
                next.seed > 0xffffffff ||
                !Array.isArray(next.path) ||
                next.path.length >= BOSS_DEPTH
            )
                throw Error('잘못된 던전 경로');
            let nextRoute = 37;
            let nextEntry = ENTRY;
            for (const side of next.path) {
                if (!Number.isInteger(side) || !SIDES[side] || side === nextEntry)
                    throw Error('잘못된 던전 문');
                nextRoute = nextRoute * 5 + side + 1;
                nextEntry = (side + 2) % 4;
            }
            const changed = seed !== next.seed || route !== nextRoute;
            seed = next.seed;
            route = nextRoute;
            entry = nextEntry;
            path = next.path.slice();
            return changed;
        },
    };
}

// A room is a shared simulation. Same-tick arrivals are resolved by the shared
// unit ID, never by connection order at render time or the viewer's player.
export function chooseDungeonDoor(route, bodies) {
    let selected = -1,
        winner = Infinity;
    for (const body of bodies) {
        if (body.offline || body.hp <= 0 || body.emergenceKind || body.id >= winner) continue;
        const side = route.crossing(body.root.position, true);
        if (side < 0) continue;
        selected = side;
        winner = body.id;
    }
    return selected;
}

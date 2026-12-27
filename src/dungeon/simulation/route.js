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

export class DungeonRoute {
    #seed;
    #path = [];
    #entry = ENTRY;
    #key = 37;

    constructor(seed) {
        this.#seed = seed;
    }

    get key() {
        return this.#key;
    }
    get depth() {
        return 1 + this.#path.length;
    }
    get entry() {
        return this.#entry;
    }
    get trap() {
        return this.depth === 2 + (statelessRandom(this.#seed, TRAP_ROOM_SALT) % 3);
    }
    get boss() {
        return this.depth === BOSS_DEPTH;
    }
    encounter() {
        if (this.trap) return ['root'];
        const pool = ROOMS[this.depth - 1];
        if (!pool) return [];
        const mix = pool[statelessRandom(this.#seed, this.#key * 8 + this.depth) % pool.length];
        const total = MAX_DUNGEON_MOBS + (this.depth - 1) * REINFORCEMENTS_PER_ROOM;
        return Array.from({ length: total }, (_, i) => mix[i % mix.length]);
    }
    crossing(position, open) {
        if (!open || this.depth === BOSS_DEPTH) return -1;
        return SIDES.findIndex(
            ([x, z], side) =>
                side !== this.#entry &&
                x * position.x + z * position.z >= ROOM_EDGE - 1.1 &&
                Math.abs(x * position.z - z * position.x) <= 2.25,
        );
    }
    enter(side) {
        if (
            !Number.isInteger(side) ||
            !SIDES[side] ||
            side === this.#entry ||
            this.depth === BOSS_DEPTH
        )
            return false;
        this.#key = this.#key * 5 + side + 1;
        this.#path.push(side);
        this.#entry = (side + 2) % 4;
        return true;
    }
    snapshot() {
        return { seed: this.#seed, path: this.#path.slice() };
    }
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
        const changed = this.#seed !== next.seed || this.#key !== nextRoute;
        this.#seed = next.seed;
        this.#key = nextRoute;
        this.#entry = nextEntry;
        this.#path = next.path.slice();
        return changed;
    }

    // A room is a shared simulation. Same-tick arrivals are resolved by the shared
    // unit ID, never by connection order at render time or the viewer's player.
    chooseDoor(bodies) {
        let selected = -1,
            winner = Infinity;
        for (const body of bodies) {
            if (body.offline || body.hp <= 0 || body.emergenceKind || body.id >= winner) continue;
            const side = this.crossing(body.root.position, true);
            if (side < 0) continue;
            selected = side;
            winner = body.id;
        }
        return selected;
    }
}

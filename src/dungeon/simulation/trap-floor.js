import { deterministicMath as fixedMath } from '../../vendor/gamekit/deterministic.js';
import { statelessRandom } from '../../vendor/gamekit/deterministic.js';
import { time } from '../../raid/simulation/rules.js';
import { ROOM_EDGE } from './route.js';

const WIDTH = 6;
const CELL = (2 * ROOM_EDGE) / WIDTH;
const PATTERNS = 3;
const PULSES = 3;
const WARNING = time.ceilTicks(1750);
const FLASH = time.ceilTicks(250);
const RECOVERY = time.ceilTicks(400);
const PULSE_TICKS = WARNING + FLASH + RECOVERY;
const LEAD = time.ceilTicks(600);
export const TRAP_TILE_COUNT = WIDTH ** 2;
const PATTERN_SALT = 0x52f36e19;

export const FLOOR_TRAP = Object.freeze({
    playerDamage: 24,
    mobDamage: 25,
    push: 7,
    lift: 5,
    safeHeight: 1,
});

export class TrapPattern {
    static coordinates(index) {
        return [index % WIDTH, Math.floor(index / WIDTH)];
    }
    static trapTileCenter(index) {
        const [x, z] = TrapPattern.coordinates(index);
        return { x: (x + 0.5) * CELL - ROOM_EDGE, z: (z + 0.5) * CELL - ROOM_EDGE };
    }
    static trapTile(position) {
        const clamp = (value) =>
            Math.max(0, Math.min(WIDTH - 1, Math.floor((value + ROOM_EDGE) / CELL)));
        return clamp(position.x) + clamp(position.z) * WIDTH;
    }
    static burnsTile({ kind, variant, pulse }, index) {
        const [x, z] = TrapPattern.coordinates(index);
        if (kind === 0) {
            const axis = variant % 2 ? z : x;
            return Math.floor((variant < 2 ? axis : WIDTH - 1 - axis) / 2) === pulse;
        }
        if (kind === 1) return (x + z) % 2 === (variant + pulse) % 2;
        const ring = Math.min(x, z, WIDTH - 1 - x, WIDTH - 1 - z);
        return ring === pulse;
    }
    static trapPatternWeight(kind, previous, streak) {
        return kind === previous ? fixedMath.pow(0.5, streak) : 1;
    }
    static pickTrapPattern(roll, previous, streak) {
        const weights = Array.from({ length: PATTERNS }, (_, i) =>
            TrapPattern.trapPatternWeight(i, previous, streak),
        );
        let target = roll * weights.reduce((total, weight) => total + weight, 0);
        for (const [kind, weight] of weights.entries()) {
            if (target < weight) return kind;
            target -= weight;
        }
        return PATTERNS - 1;
    }
    static nextPattern(seed, index, previous, streak) {
        const roll = statelessRandom(seed ^ PATTERN_SALT, index * 2) / 0x100000000;
        const kind = TrapPattern.pickTrapPattern(roll, previous, streak);
        return {
            kind,
            index,
            streak: kind === previous ? streak + 1 : 1,
            variant: statelessRandom(seed ^ PATTERN_SALT, index * 2 + 1) % 4,
        };
    }
}

export const TRAP_TILE_SIZE = CELL;

export class TrapFloor {
    #seed;
    #cast;
    #tick = 0;
    #frame = null;

    constructor(seed, roomKey) {
        this.#seed = statelessRandom(seed, roomKey);
        this.#cast = TrapPattern.nextPattern(this.#seed, 0, -1, 0);
    }

    #elapsed() {
        return this.#tick - LEAD - this.#cast.index * PULSE_TICKS * PULSES;
    }

    #pulse() {
        return Math.floor(this.#elapsed() / PULSE_TICKS);
    }

    advance() {
        this.#tick++;
        if (this.#pulse() === PULSES) {
            const { index, kind, streak } = this.#cast;
            this.#cast = TrapPattern.nextPattern(this.#seed, index + 1, kind, streak);
        }
        return this.#elapsed() >= 0 && this.#elapsed() % PULSE_TICKS === WARNING;
    }

    #hits(index) {
        return TrapPattern.burnsTile({ ...this.#cast, pulse: this.#pulse() }, index);
    }

    contact(position, ground = 0) {
        if (position.y - ground > FLOOR_TRAP.safeHeight) return null;
        const tile = TrapPattern.trapTile(position);
        return this.#hits(tile) ? { ...TrapPattern.trapTileCenter(tile), y: ground } : null;
    }

    frame() {
        const elapsed = this.#elapsed();
        if (elapsed < 0 || elapsed % PULSE_TICKS >= WARNING + FLASH) return null;
        const key = this.#cast.index * PULSES + this.#pulse();
        const live = elapsed % PULSE_TICKS >= WARNING;
        if (this.#frame?.key === key && this.#frame.live === live) return this.#frame;
        const tiles =
            this.#frame?.key === key
                ? this.#frame.tiles
                : Array.from({ length: TRAP_TILE_COUNT }, (_, index) => index).filter((i) =>
                      this.#hits(i),
                  );
        return (this.#frame = { key, live, tiles });
    }

    snapshot() {
        return {
            tick: this.#tick,
            index: this.#cast.index,
            kind: this.#cast.kind,
            streak: this.#cast.streak,
        };
    }

    restore({ tick, index, kind, streak }) {
        const expected = Math.max(0, Math.floor((tick - LEAD) / (PULSE_TICKS * PULSES)));
        if (
            !Number.isSafeInteger(tick) ||
            tick < 0 ||
            tick > time.ceilTicks(600_000) ||
            index !== expected ||
            !Number.isInteger(kind) ||
            kind < 0 ||
            kind >= PATTERNS ||
            !Number.isInteger(streak) ||
            streak < 1 ||
            streak > index + 1
        )
            throw Error('잘못된 함정 패턴 상태');
        const variant = statelessRandom(this.#seed ^ PATTERN_SALT, index * 2 + 1) % 4;
        this.#cast = { index, kind, streak, variant };
        this.#tick = tick;
        this.#frame = null;
    }
}

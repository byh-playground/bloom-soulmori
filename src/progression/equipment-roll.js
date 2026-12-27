import { DEFINITIONS, STAT, POOL } from './equipment-catalog.js';
import { SeededPRNG } from '../vendor/gamekit/deterministic.js';
import { DungeonTier } from './dungeon-tier.js';

export class EquipmentRoll {
    static #drop = Object.keys(DEFINITIONS).filter((id) => DEFINITIONS[id].starter === undefined);
    #rng;
    constructor(seed) {
        this.#rng = new SeededPRNG(seed);
    }
    definition() {
        return EquipmentRoll.#drop[this.#rng.nextInt(EquipmentRoll.#drop.length)];
    }
    static fieldLootSlot(seed) {
        return DEFINITIONS[new EquipmentRoll(seed).definition()].slot;
    }
    #range(lo, hi, q) {
        const a = Math.ceil(lo * q - 1e-7),
            b = Math.floor(hi * q + 1e-7);
        if (b < a) throw Error('유효한 수치 범위가 없습니다.');
        return (a + this.#rng.nextInt(b - a + 1)) / q;
    }
    #stat(id, tier, range) {
        const s = STAT[id],
            f = s.growth === 'scale' ? DungeonTier.scaleTier(tier) : 1 + (tier - 1) * 0.1;
        let [a, b] = range || [s.min, s.max];
        if (range && id === 'power') {
            a = Math.round(a * f);
            b = Math.round(b * f);
            return this.#range(a, b, 1);
        }
        return this.#range(Math.min(s.limit, a * f), Math.min(s.limit, b * f), s.q);
    }
    item(tier, rarity) {
        const defId = this.definition();
        const def = DEFINITIONS[defId],
            values = { [def.base]: this.#stat(def.base, tier, def.baseRange) },
            pool = POOL[def.slot].filter((id) => id !== def.base);
        for (let i = 0; i < rarity; i++) {
            const id = pool.splice(this.#rng.nextInt(pool.length), 1)[0];
            values[id] = this.#stat(id, tier);
        }
        return { defId, values };
    }
}

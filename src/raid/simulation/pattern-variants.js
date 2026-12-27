import { statelessRandom } from '../../vendor/gamekit/deterministic.js';

// One roll drives every ranged field of a cast. Exclude the immediate
// neighbourhood of the last roll for this move without retrying the RNG.
const MIN_ROLL_GAP = 0.15;
export class CastVariation {
    static nextRoll(seed, castId, previous) {
        const u = statelessRandom(seed, castId) / 0x100000000;
        if (previous == null) return u;
        const left = Math.max(0, previous - MIN_ROLL_GAP);
        const right = Math.min(1, previous + MIN_ROLL_GAP);
        const offset = u * (left + 1 - right);
        return offset < left ? offset : right + (offset - left);
    }
    static #sample({ min, max }, roll) {
        return min + (max - min) * roll;
    }
    static resolvePattern(definition, roll) {
        if (!Number.isFinite(roll) || roll < 0 || roll > 1) throw Error('잘못된 보스 공격 범위');
        const p = {
            ...definition,
            radius: CastVariation.#sample(definition.radius, roll),
            windupMs: Math.round(CastVariation.#sample(definition.windupMs, roll)),
            activeMs: Math.round(CastVariation.#sample(definition.activeMs, roll)),
        };
        if (definition.delayMs)
            p.delayMs = Math.round(CastVariation.#sample(definition.delayMs, roll));
        return p;
    }
}

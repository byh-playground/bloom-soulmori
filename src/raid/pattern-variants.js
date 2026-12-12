import { statelessRandom } from '../vendor/gamekit/deterministic.js';

// Range, anticipation and motion are paired. Recovery, damage, knockback
// and the number of hits remain properties of the original move.
const variants = [
    { id: 'quick', scale: 0.8, waveTime: 0.68 },
    { id: 'normal', scale: 1, waveTime: 1 },
    { id: 'wide', scale: 1.2, waveTime: 1.32 },
];

function tune(pattern, { scale, waveTime }) {
    if (scale === 1) return pattern;
    const tuned = {
        ...pattern,
        radius: Math.round(pattern.radius * scale * 100) / 100,
        windupMs: Math.round(pattern.windupMs * scale),
        // A travelling wave must also change speed, not just stop farther out.
        activeMs: Math.round(pattern.activeMs * (pattern.wave ? waveTime : scale)),
    };
    if (pattern.delayMs != null) tuned.delayMs = Math.round(pattern.delayMs * scale);
    return Object.freeze(tuned);
}

export function createPatternVariants(combat) {
    const table = Object.fromEntries(
        Object.entries(combat.bossPatterns).map(([kind, pattern]) => [
            kind,
            Object.fromEntries(variants.map((v) => [v.id, tune(pattern, v)])),
        ]),
    );
    function get({ kind, variant = 'normal' }) {
        const resolved = table[kind]?.[variant];
        if (!resolved?.windupMs) throw Error('잘못된 보스 공격 유형');
        return resolved;
    }
    return { get };
}

// Each attack kind has its own shuffled bag of three. Only committed casts
// consume a draw. Stateless selection never advances gear or critical-hit RNG.
export function nextVariant(seed, castId, previous) {
    const remaining = previous?.remaining || (1 << variants.length) - 1;
    const choices = variants.filter((v, i) => remaining & (1 << i) && v.id !== previous?.last);
    const choice = choices[statelessRandom(seed, castId) % choices.length];
    return { last: choice.id, remaining: remaining & ~(1 << variants.indexOf(choice)) };
}

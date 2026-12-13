import { normalizeLook } from '../progression/looks.js';

export const SHOT = Object.freeze({
    normal: 0,
    heavy: 1,
    seed: 2,
    burst: 3,
    resonance: 4,
    resonanceEcho: 5,
    resonanceEncore: 6,
});

const specialties = Object.freeze({
    feather: Object.freeze({
        dash: '장거리 구르기',
        attack: '강궁',
        every: 5,
        shot: SHOT.heavy,
        distance: 1.35,
        duration: 1,
        height: 1,
        charges: 1,
        power: 2,
    }),
    sprout: Object.freeze({
        dash: '구르기 2칸 충전',
        attack: '씨앗 화살',
        every: 4,
        shot: SHOT.seed,
        distance: 0.85,
        duration: 1,
        height: 1,
        charges: 2,
        power: 1,
        seedPower: 0.8,
        seedMs: 700,
    }),
    bunny: Object.freeze({
        dash: '체공 구르기',
        attack: '2연사',
        every: 3,
        shot: SHOT.burst,
        distance: 0.75,
        duration: 1.5,
        height: 1.35,
        charges: 1,
        power: 0.8,
        gapMs: 100,
    }),
});

export const archerSpecialty = (look) => specialties[normalizeLook(look)];

// A spent slot starts a serial refill. Another use does not reset an in-flight refill.
export function spendRoll(unit, time) {
    unit.dashCharges--;
    if (unit.dashCooldown <= 0) unit.dashCooldown = time.start(unit.dash.cooldownMs);
}

export function advanceRollRefill(unit, time) {
    if (unit.dashCharges >= unit.dash.charges) return;
    unit.dashCooldown = time.advance(unit.dashCooldown);
    if (!time.done(unit.dashCooldown)) return;
    unit.dashCharges++;
    unit.dashCooldown = unit.dashCharges < unit.dash.charges ? time.start(unit.dash.cooldownMs) : 0;
}

export function consumeSeed(unit) {
    const damage = unit.seedDamage;
    unit.seedClock = unit.seedDamage = 0;
    return damage;
}

export function seedForHit(players, attacker) {
    if (!attacker.isPlayer) return null;
    // The oldest mark wins; confirmed join order breaks equal-tick ties.
    let oldest = null;
    for (const owner of players.values()) {
        if (owner === attacker || owner.seedDamage <= 0) continue;
        if (!oldest || owner.seedClock < oldest.seedClock) oldest = owner;
    }
    return oldest;
}

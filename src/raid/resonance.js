import { SHOT } from './archer-specialties.js';

// Charge applies to an automatic volley that lands at least one arrow, not each arrow.
export const RESONANCE = Object.freeze({ volleys: 12, stillTicks: 2, power: 5 });

export function canUseResonance(unit) {
    return (
        unit.resonanceCharge >= RESONANCE.volleys &&
        unit.resonanceStill >= RESONANCE.stillTicks &&
        unit.hp > 0 &&
        !unit.airborne &&
        unit.landing <= 0 &&
        unit.dashRemaining <= 0 &&
        !unit.emergenceKind
    );
}

export function creditResonance(arrow, arrows) {
    const volley = arrow.chargeGroup;
    const body = arrow.shooter;
    if (volley == null || !body.isPlayer) return;
    body.resonanceCharge = Math.min(RESONANCE.volleys, body.resonanceCharge + 1);
    arrow.chargeGroup = null;
    // Only multi-arrow volleys need this pass; the other arrow may land later.
    if (arrow.shot !== SHOT.burst) return;
    for (const sibling of arrows) {
        if (sibling.shooter === body && sibling.chargeGroup === volley) sibling.chargeGroup = null;
    }
}

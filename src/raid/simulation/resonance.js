import { SHOT, ArcherSpecialties } from './archer-specialties.js';

// Charge applies to an automatic volley that lands at least one arrow, not each arrow.
export const RESONANCE = Object.freeze({ volleys: 12, stillMs: 50, power: 5, windupMs: 130 });

export class ResonanceRules {
    static canUseResonance(unit) {
        return (
            unit.resonanceCharge >= RESONANCE.volleys &&
            unit.resonanceStillMs >= RESONANCE.stillMs &&
            unit.hp > 0 &&
            !unit.airborne &&
            unit.landing <= 0 &&
            unit.dashRemaining <= 0 &&
            !unit.emergenceKind
        );
    }

    static isResonance(shot) {
        return (
            shot === SHOT.resonance || shot === SHOT.resonanceEcho || shot === SHOT.resonanceEncore
        );
    }

    static arrowFamily(arrow) {
        return ResonanceRules.isResonance(arrow.shot)
            ? ArcherSpecialties.forLook(arrow.shooter.participant.profile.look).shot
            : arrow.shot;
    }

    // Presentation timing is derived from the checkpointed projectile clock.
    static resonanceBowPose(age, encore = false) {
        const seconds = RESONANCE.windupMs / 1000;
        if (age < -seconds - 0.001 || age > 0.115 || (encore && age < 0)) return null;
        return age < 0
            ? { draw: 0.44 * (1 + age / seconds), visible: true }
            : { draw: -0.19 * (1 - age / 0.115), visible: false };
    }

    // Integer shares sum exactly to the original armor-adjusted cast, including
    // when all the arrows land in the same vulnerability window.
    static resonanceDamageShare(total, count, index) {
        return Math.floor((total * (index + 1)) / count) - Math.floor((total * index) / count);
    }
}

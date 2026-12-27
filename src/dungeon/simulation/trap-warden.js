import { deterministicMath as fixedMath } from '../../vendor/gamekit/deterministic.js';
import { BASE } from '../../progression/equipment-catalog.js';
import { RaidCombatRules } from '../../raid/simulation/rules.js';
import { ROSTER, MOB_EDGE } from './mob-rules.js';
import { FLOOR_TRAP } from './trap-floor.js';

export const WARDEN_GRAVITY = RaidCombatRules.createCombatRules(1).impact.gravity;
export const TRAP_WARDEN = Object.freeze({
    ...ROSTER.root,
    hp: 3500,
    speed: BASE.move * 0.75,
    scale: 1.25,
});

export class WardenFlightRules {
    static drift(value, speed, dt) {
        return Math.max(-MOB_EDGE, Math.min(MOB_EDGE, value + speed * dt));
    }

    static validateWardenFlight(flight) {
        if (
            !flight ||
            ![flight.x, flight.z, flight.y, flight.age].every(Number.isFinite) ||
            flight.age < 0 ||
            flight.age > 2 ||
            fixedMath.hypot(flight.x, flight.z) > FLOOR_TRAP.push + 1e-9 ||
            Math.abs(flight.y) > FLOOR_TRAP.lift * 2
        )
            throw Error('잘못된 함정방 몹 넉백 상태');
    }
}

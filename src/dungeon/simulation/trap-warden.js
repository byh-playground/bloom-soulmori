import { deterministicMath as fixedMath } from '../../vendor/gamekit/deterministic.js';
import { BASE } from '../../progression/equipment-catalog.js';
import { RaidCombatRules } from '../../raid/simulation/rules.js';
import { ROSTER, MOB_EDGE, MOB_GROUND } from './mob-rules.js';
import { FLOOR_TRAP } from './trap-floor.js';

const { gravity } = RaidCombatRules.createCombatRules(1).impact;
export const TRAP_WARDEN = Object.freeze({
    ...ROSTER.root,
    hp: 3500,
    speed: BASE.move * 0.75,
    scale: 1.25,
});

export function launchTrapWarden(mob, origin) {
    const p = mob.root.position;
    let dx = p.x - origin.x;
    const dz = p.z - origin.z;
    if (!dx && !dz) dx = 1;
    const push = FLOOR_TRAP.push / fixedMath.hypot(dx, dz);
    mob.flight = { x: dx * push, z: dz * push, y: FLOOR_TRAP.lift, age: 0 };
    mob.warn.visible = false;
    mob.phase = 'recover';
    mob.age = 0;
    mob.walking = false;
    mob.velocity.set(dx * push, 0, dz * push);
}

function drift(value, speed, dt) {
    return Math.max(-MOB_EDGE, Math.min(MOB_EDGE, value + speed * dt));
}

export function stepTrapWarden(mob, dt) {
    const f = mob.flight;
    const p = mob.root.position;
    f.age += dt;
    f.y -= gravity * dt;
    p.y += f.y * dt;
    p.x = drift(p.x, f.x, dt);
    p.z = drift(p.z, f.z, dt);
    mob.velocity.set(f.x, 0, f.z);
    const drag = fixedMath.exp(-1.3 * dt);
    f.x *= drag;
    f.z *= drag;
    if (p.y > MOB_GROUND) return;
    p.y = MOB_GROUND;
    mob.flight = null;
    mob.velocity.set(0, 0, 0);
}

export function validateWardenFlight(flight) {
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

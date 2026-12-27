import { deterministicMath as fixedMath } from '../../vendor/gamekit/deterministic.js';
import { SHOT } from './archer-specialties.js';
import { canUseResonance, RESONANCE, resonanceDamageShare } from './resonance.js';
import { RaidLoadout } from '../../progression/model.js';

export function aimResonanceMuzzle(out, shooter, target) {
    const origin = shooter.root.position;
    const yaw = fixedMath.atan2(target.x - origin.x, target.z - origin.z);
    return out.set(
        origin.x + fixedMath.sin(yaw) * 0.7,
        origin.y + 1.15,
        origin.z + fixedMath.cos(yaw) * 0.7,
    );
}

function styleResonanceArrow(arrow, family, shooter, caster) {
    if (family === SHOT.heavy) {
        arrow.arcHeight *= 0.18;
        arrow.flightTime = 0.32;
    } else if (family === SHOT.seed) {
        arrow.arcHeight = Math.max(2.1, arrow.arcHeight + 1.6);
        arrow.flightTime = shooter === caster ? 0.59 : 0.34 + (shooter.id % 5) * 0.043;
    } else {
        arrow.arcHeight *= 0.48;
        arrow.flightTime = 0.39;
    }
}

function eligibleShooters(units, isSoulEmerging, u) {
    const shooters = [u];
    for (const soul of units) {
        if (soul.isUserSoul && soul.ownerId === u.id && soul.hp > 0 && !isSoulEmerging(soul))
            shooters.push(soul);
    }
    return shooters;
}

export function createResonanceCast(
    THREE,
    { boss, dungeon, units, nearestBody, isSoulEmerging, tierCombat, spawnArrowProjectile },
) {
    return function fireResonance(u) {
        if (!canUseResonance(u) || boss.hp <= 0) return;
        const mob = dungeon?.active && dungeon.nearest(u.root.position, u.attackRange);
        if (dungeon?.active && !mob) return;
        u.resonanceCharge = 0;
        const target = mob
            ? mob.root.position.clone().addScaledVector(mob.velocity, 0.35)
            : nearestBody(u.root.position);
        const family = u.specialty.shot;
        const land = target.clone().add(new THREE.Vector3(0, 1.35, 0));
        const shooters = eligibleShooters(units, isSoulEmerging, u);
        const { power, pen, penRatio } = u.participant.profile;
        const total = RaidLoadout.mitigatedDamage(
            power * RESONANCE.power,
            tierCombat.armor,
            0,
            pen,
            penRatio,
        );
        const exposedTotal = Math.round(total * 1.35);
        const count = shooters.length * (family === SHOT.burst ? 2 : 1);
        let part = 0;
        const muzzle = new THREE.Vector3();
        const fire = (shooter, shot, delay) => {
            const arrow = spawnArrowProjectile(
                shooter,
                aimResonanceMuzzle(muzzle, shooter, land),
                land,
                true,
                resonanceDamageShare(total, count, part),
                shot,
                delay,
            );
            arrow.resonanceBoosted = resonanceDamageShare(exposedTotal, count, part++);
            styleResonanceArrow(arrow, family, shooter, u);
        };
        for (const shooter of shooters)
            fire(shooter, shooter === u ? SHOT.resonance : SHOT.resonanceEcho, RESONANCE.windupMs);
        if (family === SHOT.burst)
            for (const shooter of shooters)
                fire(shooter, SHOT.resonanceEncore, RESONANCE.windupMs + u.specialty.gapMs);
    };
}

import { deterministicMath as fixedMath } from '../../vendor/gamekit/deterministic.js';
import { SHOT } from './archer-specialties.js';
import { ResonanceRules, RESONANCE } from './resonance.js';
import { RaidLoadout } from '../../progression/model.js';

export class ResonanceCast {
    #three;
    #ports;
    constructor(THREE, ports) {
        this.#three = THREE;
        this.#ports = ports;
    }
    static aimMuzzle(out, shooter, target) {
        const origin = shooter.root.position;
        const yaw = fixedMath.atan2(target.x - origin.x, target.z - origin.z);
        return out.set(
            origin.x + fixedMath.sin(yaw) * 0.7,
            origin.y + 1.15,
            origin.z + fixedMath.cos(yaw) * 0.7,
        );
    }

    static #eligibleShooters(units, isSoulEmerging, u) {
        const shooters = [u];
        for (const soul of units) {
            if (soul.isUserSoul && soul.ownerId === u.id && soul.hp > 0 && !isSoulEmerging(soul))
                shooters.push(soul);
        }
        return shooters;
    }

    fire(u) {
        const THREE = this.#three;
        const {
            boss,
            dungeon,
            units,
            nearestBody,
            isSoulEmerging,
            tierCombat,
            spawnArrowProjectile,
        } = this.#ports;
        if (!ResonanceRules.canUseResonance(u) || boss.hp <= 0) return;
        const mob = dungeon?.active && dungeon.nearest(u.root.position, u.attackRange);
        if (dungeon?.active && !mob) return;
        u.spendResonance();
        const target = mob
            ? mob.root.position.clone().addScaledVector(mob.velocity, 0.35)
            : nearestBody(u.root.position);
        const family = u.specialty.shot;
        const land = target.clone().add(new THREE.Vector3(0, 1.35, 0));
        const shooters = ResonanceCast.#eligibleShooters(units, isSoulEmerging, u);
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
                ResonanceCast.aimMuzzle(muzzle, shooter, land),
                land,
                true,
                ResonanceRules.resonanceDamageShare(total, count, part),
                shot,
                delay,
            );
            arrow.configureResonance(
                ResonanceRules.resonanceDamageShare(exposedTotal, count, part++),
                family,
                shooter,
                u,
            );
        };
        for (const shooter of shooters)
            fire(shooter, shooter === u ? SHOT.resonance : SHOT.resonanceEcho, RESONANCE.windupMs);
        if (family === SHOT.burst)
            for (const shooter of shooters)
                fire(shooter, SHOT.resonanceEncore, RESONANCE.windupMs + u.specialty.gapMs);
    }
}

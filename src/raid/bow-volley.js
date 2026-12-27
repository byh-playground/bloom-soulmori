import { deterministicMath as fixedMath } from '../vendor/gamekit/deterministic.js';
import { SHOT } from './simulation/archer-specialties.js';

class BowVolleyGeometry {
    static arrowLanding(THREE, unit, angle, distance, height) {
        return new THREE.Vector3(
            unit.root.position.x + fixedMath.sin(angle) * distance,
            height,
            unit.root.position.z + fixedMath.cos(angle) * distance,
        );
    }
}

export class BowVolley {
    #THREE;
    #ports;
    #specialtyVolley(unit, muzzle, yaw, dist, radius, height, group) {
        const THREE = this.#THREE,
            spawn = this.#ports.spawnArrowProjectile;
        const { shot, power, gapMs } = unit.specialty;
        const land = BowVolleyGeometry.arrowLanding(
            THREE,
            unit,
            yaw,
            Math.max(0.8, dist - radius * 0.55),
            height,
        );
        const damage = unit.participant.profile.power * power;
        spawn(unit, muzzle, land, true, damage, shot, 0, group);
        if (shot === SHOT.burst) spawn(unit, muzzle, land, true, damage, shot, gapMs, group);
        unit.setRecoil(1);
    }

    #normalVolley(unit, muzzle, yaw, dist, radius, height, group) {
        const THREE = this.#THREE,
            spawn = this.#ports.spawnArrowProjectile;
        const land = BowVolleyGeometry.arrowLanding(
            THREE,
            unit,
            yaw,
            Math.max(0.8, dist - radius * 0.55),
            height,
        );
        const profile = unit.participant.profile;
        const power = profile.power * (unit.isUserSoul ? profile.soulDamage : 1);
        spawn(unit, muzzle, land, false, power, SHOT.normal, 0, group);
        unit.setRecoil(0.65);
    }

    #scatterVolley(unit, muzzle, yaw, dist, radius, group, spread) {
        const THREE = this.#THREE,
            spawn = this.#ports.spawnArrowProjectile;
        const profile = unit.participant.profile;
        const count = profile.scatter;
        const aimDist = Math.max(1.2, dist - radius * 0.45);
        const damage = Math.max(
            1,
            Math.round(profile.power * 0.62 * (unit.isUserSoul ? profile.soulDamage : 1)),
        );
        for (let i = 0; i < count; i++) {
            const t = i / (count - 1) - 0.5;
            const angle = yaw + t * spread;
            const spreadDist = aimDist * (0.94 + Math.abs(t) * 0.18);
            const land = BowVolleyGeometry.arrowLanding(
                THREE,
                unit,
                angle,
                spreadDist,
                1.1 + (i % 3) * 0.45,
            );
            spawn(
                unit,
                muzzle,
                land,
                true,
                damage,
                SHOT.normal,
                0,
                group && i === 0 ? group : null,
            );
        }
        unit.setRecoil(1);
    }

    constructor(THREE, ports) {
        this.#THREE = THREE;
        this.#ports = ports;
    }
    #showSpecialtyMuzzle(muzzle, shot) {
        const { spawnDebris, archerImpact } = this.#ports;
        spawnDebris(muzzle, archerImpact[shot].color, shot === SHOT.heavy ? 6 : 3, 5);
    }
    #showScatterMuzzle(unit, muzzle, local) {
        const { triggerShake, spawnShockwaveRing, spawnDebris } = this.#ports;
        if (!unit.isPlayer && !unit.isUserSoul) return;
        if (local) triggerShake(0.22);
        const tint = unit.isUserSoul ? 0xc4b5fd : 0xfde047;
        spawnShockwaveRing(unit.root.position, 2.2, tint);
        spawnDebris(muzzle, tint, 5, 5);
    }
    fire(unit, aim, isMob, simTick) {
        const THREE = this.#THREE,
            { combat, player, preview, cue, triggerShake } = this.#ports;
        const radius = isMob ? 0.6 : combat.bossRadius;
        const height = isMob ? 1 : 1.35;
        const dx = aim.x - unit.root.position.x;
        const dz = aim.z - unit.root.position.z;
        const dist = Math.max(0.5, fixedMath.hypot(dx, dz));
        const yaw = fixedMath.atan2(dx, dz);
        const isScatter = unit.nextBowShot(yaw, combat.scatterEvery);
        const group = !preview && unit.isPlayer ? simTick : null;
        const local = unit === player();
        if (local) cue(isScatter && (preview || !unit.specialty) ? 'scatter' : 'shot');
        unit.markShot(isScatter);
        const muzzle = unit.root.position
            .clone()
            .add(new THREE.Vector3(fixedMath.sin(yaw) * 0.7, 1.15, fixedMath.cos(yaw) * 0.7));

        if (!isScatter) {
            this.#normalVolley(unit, muzzle, yaw, dist, radius, height, group);
            if (local) triggerShake(0.045);
            return;
        }
        if (unit.specialty) {
            this.#specialtyVolley(unit, muzzle, yaw, dist, radius, height, group);
            if (local) this.#showSpecialtyMuzzle(muzzle, unit.specialty.shot);
            return;
        }
        this.#scatterVolley(unit, muzzle, yaw, dist, radius, group, combat.scatterSpreadRad);
        this.#showScatterMuzzle(unit, muzzle, local);
    }
}

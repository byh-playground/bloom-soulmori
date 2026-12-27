import { SHOT } from './simulation/archer-specialties.js';
import * as THREE from '../vendor/three/three.module.js';
import { ObjectPool } from '../vendor/gamekit/object-pool.js';

import { RESONANCE } from './simulation/resonance.js';
import { RaidArrowPath } from './simulation/arrow-arc.js';
import { ResonanceCast } from './simulation/resonance-cast.js';

// The live authority projectile owns its mutable flight/credit state. Render frames
// and checkpoints keep their current flat wire shape; no class identity is serialized.
export class RaidProjectile {
    constructor(fields) {
        Object.assign(this, fields);
    }

    setProgressReader(readProgress) {
        this.readProgress = readProgress;
    }

    addAge(dt) {
        this.age += dt;
    }

    launchFromCurrentMuzzle() {
        ResonanceCast.aimMuzzle(this.start, this.shooter, this.end);
        this.group.position.copy(this.start);
    }

    trace(progress, scratch, isReplaying) {
        this.group.visible = true;
        const prevPos = scratch.previous.copy(this.group.position);
        const curPos = RaidArrowPath.sample(scratch.arc, this, progress);
        this.group.position.copy(curPos);
        const tangent = scratch.direction.copy(curPos).sub(prevPos);
        // Preserve checkpoint rotations without updating the hierarchy on replay.
        if (tangent.lengthSq() > 1e-6 && !(isReplaying() && progress >= 1)) {
            scratch.facing.lookAt(curPos.add(tangent), this.group.position, this.group.up);
            this.group.quaternion.setFromRotationMatrix(scratch.facing);
        }
    }

    clearCharge() {
        this.chargeGroup = null;
    }

    configureResonance(boosted, family, shooter, caster) {
        this.resonanceBoosted = boosted;
        if (family === SHOT.heavy) {
            this.arcHeight *= 0.18;
            this.flightTime = 0.32;
        } else if (family === SHOT.seed) {
            this.arcHeight = Math.max(2.1, this.arcHeight + 1.6);
            this.flightTime = shooter === caster ? 0.59 : 0.34 + (shooter.id % 5) * 0.043;
        } else {
            this.arcHeight *= 0.48;
            this.flightTime = 0.39;
        }
    }

    restoreFlight(saved) {
        this.age = saved.age;
        this.flightTime = saved.flightTime;
        this.arcHeight = saved.arcHeight;
        this.chargeGroup = saved.chargeGroup;
        this.resonanceBoosted = saved.resonanceBoosted;
    }
}

export class RaidProjectileAuthority {
    #ports;
    #arrows;
    #order = 0;
    #groups = new ObjectPool(() => new THREE.Group());

    constructor({ arrows, ...ports }) {
        this.#arrows = arrows;
        this.#ports = ports;
        // These two methods are passed as read/spawn ports by existing weapon systems.
        this.arrowProgress = this.arrowProgress.bind(this);
        this.spawnArrowProjectile = this.spawnArrowProjectile.bind(this);
    }

    get length() {
        return this.#arrows.length;
    }
    at(index) {
        return this.#arrows.at(index);
    }

    arrowProgress(arrow) {
        return this.#ports.clamp(arrow.age / arrow.flightTime, 0, 1);
    }

    releaseDetached(arrow) {
        this.#ports.onRelease?.(arrow);
        this.#groups.release(arrow.group);
    }

    removeAt(index, arrow) {
        this.releaseDetached(arrow);
        this.#arrows.splice(index, 1);
    }

    removeShooters(owned) {
        for (let i = this.#arrows.length - 1; i >= 0; i--) {
            const arrow = this.#arrows[i];
            if (!owned.has(arrow.shooter)) continue;
            this.removeAt(i, arrow);
        }
    }

    detachAll() {
        return this.#arrows.splice(0);
    }

    clear() {
        for (const arrow of this.detachAll()) this.releaseDetached(arrow);
    }

    adopt(arrow) {
        this.#arrows.push(arrow);
    }

    creditResonance(arrow) {
        const volley = arrow.chargeGroup;
        const body = arrow.shooter;
        if (volley == null || !body.isPlayer) return;
        body.gainResonance(RESONANCE.volleys);
        arrow.clearCharge();
        // Only multi-arrow volleys need this pass; the other arrow may land later.
        if (arrow.shot !== SHOT.burst) return;
        for (const sibling of this.#arrows) {
            if (sibling.shooter === body && sibling.chargeGroup === volley) sibling.clearCharge();
        }
    }

    spawnArrowProjectile(
        shooter,
        startPos,
        endPos,
        isScatter,
        damage,
        shot = SHOT.normal,
        delayMs = 0,
        chargeGroup = null,
    ) {
        const { clamp, planarDistance, onSpawn } = this.#ports;
        const profile = shooter.participant.profile;
        const dist = planarDistance(startPos, endPos);
        const baseFlightTime = clamp(0.18 + dist * 0.026, 0.18, 0.62);
        const flightTime =
            profile.projectileSpeed > 0
                ? Math.max(0.12, dist / (dist / baseFlightTime + profile.projectileSpeed))
                : baseFlightTime;
        const arcHeight = clamp(0.65 + dist * 0.24 + (isScatter ? 0.25 : 0), 0.7, 5.2);

        const group = this.#groups.acquire();
        group.rotation.set(0, 0, 0);
        group.scale.setScalar(1);
        group.position.copy(startPos);
        group.visible = delayMs === 0;
        if (shot === SHOT.heavy || shot === SHOT.resonance) group.scale.set(1.55, 1.55, 1.35);

        const arrow = new RaidProjectile({
            shooter,
            group,
            order: this.#order++,
            start: startPos.clone(),
            end: endPos.clone(),
            age: -delayMs / 1000,
            flightTime: shot === SHOT.heavy ? flightTime * 0.74 : flightTime,
            arcHeight,
            isScatter,
            shot,
            damage,
            chargeGroup,
            resonanceBoosted: null,
        });
        onSpawn?.(arrow, this.arrowProgress);
        this.adopt(arrow);
        return arrow;
    }
}

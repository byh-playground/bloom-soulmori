import { SHOT } from './simulation/archer-specialties.js';
import {
    RaidRenderPose,
    applyRaidRenderPose,
    captureRaidRenderPose,
} from './render-presentation.js';
import * as THREE from 'three';
import { ObjectPool } from '../vendor/gamekit/object-pool.js';

export function createRaidProjectiles({ clamp, planarDistance, actors, arrows }) {
    // Recycle only empty transforms. The order and registry identity belong to this raid.
    const arrowGroups = new ObjectPool(() => new THREE.Group());
    let arrowOrder = 0;
    class ArrowPose extends RaidRenderPose {
        static capture(out, arrow) {
            return captureRaidRenderPose(out, arrow.group, arrowProgress(arrow));
        }
        static apply(arrow, pose) {
            applyRaidRenderPose(arrow.group, pose);
        }
    }
    function arrowProgress(arrow) {
        return clamp(arrow.age / arrow.flightTime, 0, 1);
    }

    function releaseArrow(arrow) {
        actors.removeEffect(arrow);
        arrowGroups.release(arrow.group);
    }

    function spawnArrowProjectile(
        shooter,
        startPos,
        endPos,
        isScatter,
        damage,
        shot = SHOT.normal,
        delayMs = 0,
        chargeGroup = null,
    ) {
        const profile = shooter.participant.profile;
        const dist = planarDistance(startPos, endPos);
        const baseFlightTime = clamp(0.18 + dist * 0.026, 0.18, 0.62);
        const flightTime =
            profile.projectileSpeed > 0
                ? Math.max(0.12, dist / (dist / baseFlightTime + profile.projectileSpeed))
                : baseFlightTime;
        const arcHeight = clamp(0.65 + dist * 0.24 + (isScatter ? 0.25 : 0), 0.7, 5.2);

        const group = arrowGroups.acquire();
        group.rotation.set(0, 0, 0);
        group.scale.setScalar(1);
        group.position.copy(startPos);
        group.visible = delayMs === 0;
        if (shot === SHOT.heavy || shot === SHOT.resonance) group.scale.set(1.55, 1.55, 1.35);

        const arrow = {
            shooter,
            group,
            order: arrowOrder++,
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
        };
        // The instanced arrow batch reads local transforms. Its empty Group needs no scene traversal.
        actors.addEffect(null, arrow, ArrowPose);
        arrows.push(arrow);
        return arrow;
    }

    return { arrowProgress, releaseArrow, spawnArrowProjectile };
}

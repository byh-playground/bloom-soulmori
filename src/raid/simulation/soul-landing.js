import { deterministicMath as fixedMath } from '../../vendor/gamekit/deterministic.js';
import { SOUL_AI } from './rules.js';

function aimLanding(boss, u, origin, direction, landingOutward) {
    const anchor =
        boss.action?.kind === 'LEAP' && boss.action.phase !== 'RECOVER'
            ? boss.action.point
            : boss.root.position;
    const outward = landingOutward.set(origin.x - anchor.x, 0, origin.z - anchor.z);
    if (outward.lengthSq() < 0.0001) outward.copy(direction || u.lastMove);
    if (outward.lengthSq() < 0.0001) outward.set(1, 0, 0);
    outward.normalize();
    const baseAngle = fixedMath.atan2(outward.z, outward.x) + ((u.id % 3) - 1) * 0.15;
    return { anchor, baseAngle };
}

function crowdCost(p, reservedPositions, spacing) {
    let crowdPenalty = 0;
    for (const reserved of reservedPositions) {
        const dx = p.x - reserved.x;
        const dz = p.z - reserved.z;
        if (Math.abs(dx) > spacing || Math.abs(dz) > spacing) continue;
        crowdPenalty += Math.max(0, spacing - fixedMath.hypot(dx, dz));
    }
    return crowdPenalty;
}

function createLandingClearance({
    boss,
    combat,
    wave,
    charge,
    planarDistance,
    nearestBody,
    currentSoulHazard,
}) {
    const landingClearanceRadius = Math.max(
        combat.bossPatterns.SWEEP.radius.max,
        wave || charge ? 0 : combat.bossPatterns.SPIN.radius.max,
    );
    return function soulLandingClearance(pos, hazard) {
        if (boss.hp <= 0) return Infinity;
        const radius = landingClearanceRadius;
        // The next close-range cast must not catch a soul at its materialization site.
        let clearance = planarDistance(pos, nearestBody(pos)) - radius - SOUL_AI.landingMargin;
        if (charge || wave || boss.action?.kind === 'BOLT') hazard = currentSoulHazard(pos);
        if (boss.action?.kind === 'LEAP' && boss.action.phase !== 'RECOVER') {
            clearance = Math.min(
                clearance,
                planarDistance(pos, boss.action.point) - radius - SOUL_AI.landingMargin,
            );
        }
        if (hazard)
            clearance = Math.min(
                clearance,
                planarDistance(pos, hazard.center) - hazard.radius - SOUL_AI.landingMargin,
            );
        return clearance;
    };
}

function createLandingSearch(
    THREE,
    { boss, units, isSoulEmerging, planarDistance, clampArena, currentSoulHazard },
    soulLandingClearance,
) {
    // One synchronous search at a time. Callers copy the selected point into the soul.
    const landingCandidate = new THREE.Vector3();
    const landingBest = new THREE.Vector3();
    const landingOutward = new THREE.Vector3();
    const cosines = new Float64Array(SOUL_AI.landingAngles);
    const sines = new Float64Array(SOUL_AI.landingAngles);
    const reservedPositions = [];
    return function chooseSoulLanding(u, origin, direction, maxDistance = Infinity) {
        const hazard = currentSoulHazard(origin);
        const { anchor, baseAngle } = aimLanding(boss, u, origin, direction, landingOutward);
        for (const other of units) {
            if (other === u || other.hp <= 0) continue;
            reservedPositions.push(
                isSoulEmerging(other) ? other.emergenceTarget : other.root.position,
            );
        }
        const p = landingCandidate;
        const best = landingBest;
        const spacing = SOUL_AI.landingSpacing;
        const minRange = u.attackRange * SOUL_AI.rangeMinRatio;
        const maxRange = u.attackRange * SOUL_AI.rangeMaxRatio;
        let hasCandidate = false;
        let bestScore = -Infinity;

        function scoreCandidate(travel) {
            if (!hasCandidate) {
                best.copy(p);
                hasCandidate = true;
            }
            // All penalties are nonnegative. A tie keeps the earlier candidate.
            if (travel > maxDistance + 1e-6 || 1000 - travel <= bestScore) return;
            const clearance = soulLandingClearance(p, hazard);
            const range = planarDistance(p, anchor);
            const rangePenalty = Math.max(0, minRange - range, range - maxRange);
            const baseScore =
                (clearance >= 0 ? 1000 : clearance * 50) - travel - rangePenalty * 0.55;
            if (baseScore <= bestScore) return;
            const crowdPenalty = crowdCost(p, reservedPositions, spacing);
            // Safe positions dominate. If none exists, choose maximum clearance, not a wall-clamped dead end.
            const score =
                baseScore - crowdPenalty * 5 - (travel < SOUL_AI.landingMinTravel ? 4 : 0);
            if (score > bestScore) {
                bestScore = score;
                best.copy(p);
            }
        }

        for (let i = 0; i < SOUL_AI.landingAngles; i++) {
            const a = baseAngle + (i * Math.PI * 2) / SOUL_AI.landingAngles;
            cosines[i] = fixedMath.cos(a);
            sines[i] = fixedMath.sin(a);
        }
        for (const r of SOUL_AI.landingRings) {
            if (r > maxDistance) continue;
            for (let i = 0; i < SOUL_AI.landingAngles; i++) {
                clampArena(p.set(origin.x + cosines[i] * r, 0, origin.z + sines[i] * r));
                const travel = planarDistance(p, origin);
                if (travel >= SOUL_AI.landingMinTravel) scoreCandidate(travel);
            }
        }
        // Score the clamped origin last, as the fallback for corners and bounded corrections.
        clampArena(p.copy(origin).setY(0));
        scoreCandidate(planarDistance(p, origin));
        reservedPositions.length = 0;
        return best;
    };
}

export function createSoulLanding(THREE, options) {
    const soulLandingClearance = createLandingClearance(options);
    const chooseSoulLanding = createLandingSearch(THREE, options, soulLandingClearance);
    return { soulLandingClearance, chooseSoulLanding };
}

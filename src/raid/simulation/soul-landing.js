import { deterministicMath as fixedMath } from '../../vendor/gamekit/deterministic.js';
import { SOUL_AI } from './rules.js';

export class SoulLanding {
    #options;
    #landingClearanceRadius;
    #landingCandidate;
    #landingBest;
    #landingOutward;
    #cosines;
    #sines;
    #reservedPositions = [];
    #aimLanding(boss, u, origin, direction) {
        const anchor =
            boss.action?.kind === 'LEAP' && boss.action.phase !== 'RECOVER'
                ? boss.action.point
                : boss.root.position;
        const outward = this.#landingOutward.set(origin.x - anchor.x, 0, origin.z - anchor.z);
        if (outward.lengthSq() < 0.0001) outward.copy(direction || u.lastMove);
        if (outward.lengthSq() < 0.0001) outward.set(1, 0, 0);
        outward.normalize();
        const baseAngle = fixedMath.atan2(outward.z, outward.x) + ((u.id % 3) - 1) * 0.15;
        return { anchor, baseAngle };
    }

    static #crowdCost(p, reservedPositions, spacing) {
        let crowdPenalty = 0;
        for (const reserved of reservedPositions) {
            const dx = p.x - reserved.x;
            const dz = p.z - reserved.z;
            if (Math.abs(dx) > spacing || Math.abs(dz) > spacing) continue;
            crowdPenalty += Math.max(0, spacing - fixedMath.hypot(dx, dz));
        }
        return crowdPenalty;
    }

    constructor(THREE, options) {
        this.#options = options;
        const { combat, wave, charge } = options;
        this.#landingClearanceRadius = Math.max(
            combat.bossPatterns.SWEEP.radius.max,
            wave || charge ? 0 : combat.bossPatterns.SPIN.radius.max,
        );
        // One synchronous search at a time. Callers copy the selected point into the soul.
        this.#landingCandidate = new THREE.Vector3();
        this.#landingBest = new THREE.Vector3();
        this.#landingOutward = new THREE.Vector3();
        this.#cosines = new Float64Array(SOUL_AI.landingAngles);
        this.#sines = new Float64Array(SOUL_AI.landingAngles);
    }
    soulLandingClearance(pos, hazard) {
        const { boss, wave, charge, planarDistance, nearestBody, currentSoulHazard } =
            this.#options;
        if (boss.hp <= 0) return Infinity;
        const radius = this.#landingClearanceRadius;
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
    }
    #scoreCandidate(travel, query) {
        const { maxDistance, hazard, anchor, minRange, maxRange } = query;
        const { planarDistance } = this.#options;
        const p = this.#landingCandidate,
            best = this.#landingBest;
        const spacing = SOUL_AI.landingSpacing,
            reservedPositions = this.#reservedPositions;
        if (!query.hasCandidate) {
            best.copy(p);
            query.hasCandidate = true;
        }
        // All penalties are nonnegative. A tie keeps the earlier candidate.
        if (travel > maxDistance + 1e-6 || 1000 - travel <= query.bestScore) return;
        const clearance = this.soulLandingClearance(p, hazard);
        const range = planarDistance(p, anchor);
        const rangePenalty = Math.max(0, minRange - range, range - maxRange);
        const baseScore = (clearance >= 0 ? 1000 : clearance * 50) - travel - rangePenalty * 0.55;
        if (baseScore <= query.bestScore) return;
        const crowdPenalty = SoulLanding.#crowdCost(p, reservedPositions, spacing);
        // Safe positions dominate. If none exists, choose maximum clearance, not a wall-clamped dead end.
        const score = baseScore - crowdPenalty * 5 - (travel < SOUL_AI.landingMinTravel ? 4 : 0);
        if (score > query.bestScore) {
            query.bestScore = score;
            best.copy(p);
        }
    }

    chooseSoulLanding(u, origin, direction, maxDistance = Infinity) {
        const { boss, units, isSoulEmerging, planarDistance, clampArena, currentSoulHazard } =
            this.#options;
        const reservedPositions = this.#reservedPositions;
        const cosines = this.#cosines,
            sines = this.#sines;
        const hazard = currentSoulHazard(origin);
        const { anchor, baseAngle } = this.#aimLanding(boss, u, origin, direction);
        for (const other of units) {
            if (other === u || other.hp <= 0) continue;
            reservedPositions.push(
                isSoulEmerging(other) ? other.emergenceTarget : other.root.position,
            );
        }
        const p = this.#landingCandidate;
        const best = this.#landingBest;
        const minRange = u.attackRange * SOUL_AI.rangeMinRatio;
        const maxRange = u.attackRange * SOUL_AI.rangeMaxRatio;
        const query = {
            maxDistance,
            hazard,
            anchor,
            minRange,
            maxRange,
            hasCandidate: false,
            bestScore: -Infinity,
        };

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
                if (travel >= SOUL_AI.landingMinTravel) this.#scoreCandidate(travel, query);
            }
        }
        // Score the clamped origin last, as the fallback for corners and bounded corrections.
        clampArena(p.copy(origin).setY(0));
        this.#scoreCandidate(planarDistance(p, origin), query);
        reservedPositions.length = 0;
        return best;
    }
}

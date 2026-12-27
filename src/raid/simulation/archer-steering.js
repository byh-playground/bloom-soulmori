import { deterministicMath as fixedMath } from '../../vendor/gamekit/deterministic.js';
import { statelessRandom } from '../../vendor/gamekit/deterministic.js';
import { SOUL_AI, DT, time } from './rules.js';

const SHOWCASE_SOUL_TARGET = 5;
const SHOWCASE_EARLY_DASH_CHANCE = 0.25;

export class RaidArcherSteering {
    #scratch;
    #walkEscape;
    #dashEscape;
    constructor(THREE, options) {
        // Directions are consumed immediately; walking and dash escape attempts keep separate results.
        this.#scratch = {
            ...options,
            soulHeading: new THREE.Vector3(),
            soulEndpoint: new THREE.Vector3(),
            soulNeighbor: new THREE.Vector3(),
            soulDesired: new THREE.Vector3(),
            soulStrafe: new THREE.Vector3(),
            soulBest: new THREE.Vector3(),
        };
        this.#walkEscape = { dir: new THREE.Vector3(), clearance: 0 };
        this.#dashEscape = { dir: new THREE.Vector3(), clearance: 0 };
    }
    // Choose an escape direction using actual bounded endpoints; a radial vector into a
    // wall is not a valid dodge. Compare both walking and existing dash movement.
    #soulEscapeDirection(u, hazard, distance, result) {
        const {
            soulDesired,
            soulHeading,
            soulEndpoint,
            planarDistance,
            clampArena,
            nearestBody,
            combat,
        } = this.#scratch;
        const pos = u.root.position;
        const away = soulDesired.set(pos.x - hazard.center.x, 0, pos.z - hazard.center.z);
        if (away.lengthSq() < 0.0001)
            away.set(fixedMath.cos(u.id * 2.4), 0, fixedMath.sin(u.id * 2.4));
        away.normalize();
        const yaw = fixedMath.atan2(away.z, away.x);
        const best = result.dir.set(0, 0, 0);
        let bestScore = -Infinity,
            bestClearance = planarDistance(pos, hazard.center) - hazard.radius;
        for (let i = 0; i < 16; i++) {
            const a = yaw + (i * Math.PI * 2) / 16;
            const dir = soulHeading.set(fixedMath.cos(a), 0, fixedMath.sin(a));
            const end = clampArena(soulEndpoint.copy(pos).addScaledVector(dir, distance));
            const moved = planarDistance(pos, end);
            const clearance = planarDistance(end, hazard.center) - hazard.radius;
            const bodyGap = planarDistance(end, nearestBody(end)) - combat.bossRadius - 0.35;
            const score = clearance - Math.max(0, -bodyGap) * 5 - (distance - moved) * 0.6;
            if (score > bestScore) {
                bestScore = score;
                best.copy(dir);
                bestClearance = clearance;
            }
        }
        result.clearance = bestClearance;
        return result;
    }

    #dungeonDirection(u) {
        const { dungeon, units, soulDesired, soulBest } = this.#scratch;
        const enemy = dungeon.nearest(u.root.position);
        if (!enemy) {
            const owner = units.find((body) => body.isPlayer && body.id === u.ownerId);
            return owner
                ? soulDesired
                      .subVectors(owner.root.position, u.root.position)
                      .setY(0)
                      .normalize()
                      .multiplyScalar(0.45)
                : soulBest.set(0, 0, 0);
        }
        const direction = soulDesired.subVectors(enemy.root.position, u.root.position).setY(0);
        return direction.length() > u.attackRange * 0.77
            ? direction.normalize()
            : direction.set(0, 0, 0);
    }

    static #shouldDash(preview, launchSeed, unit, hazardId) {
        return (
            !preview ||
            !unit.isPlayer ||
            unit.participant.deaths >= SHOWCASE_SOUL_TARGET ||
            statelessRandom(launchSeed, hazardId) / 0x100000000 < SHOWCASE_EARLY_DASH_CHANCE
        );
    }

    #dodgeWarning(u, hazard, walkEscape, dashEscape) {
        const { preview, launchSeed, startDash } = this.#scratch;
        const walkDistance =
            u.moveSpeed *
            Math.max(
                DT,
                Math.min(0.45, hazard.sweep && hazard.active ? 0.25 : hazard.until / 1000),
            );
        const walk = this.#soulEscapeDirection(u, hazard, walkDistance, walkEscape);
        // A sufficiently safe walk or a used escape cannot take the dash branch.
        if (!(walk.clearance < SOUL_AI.dangerMargin) || u.aiEvadeCast === hazard.id) {
            return walk.dir;
        }
        const dash = this.#soulEscapeDirection(
            u,
            hazard,
            (u.dash.speed * u.dash.durationMs) / 1000,
            dashEscape,
        );
        // Normal movement first. A dash is not an always-on immunity or a perfect predictor.
        if (
            dash.clearance > walk.clearance + 0.25 &&
            RaidArcherSteering.#shouldDash(preview, launchSeed, u, hazard.id) &&
            startDash(u, dash.dir)
        ) {
            u.markEvaded(hazard.id);
            return dash.dir;
        }
        return walk.dir;
    }

    #respondToHazard(u, pos, hazard, walkEscape, dashEscape) {
        const { planarDistance } = this.#scratch;
        const simTick = this.#scratch.readTick();
        u.observeWarning(hazard.id, simTick);
        const reaction = SOUL_AI.reactionMs + ((u.id % 5) * SOUL_AI.reactionSpreadMs) / 4;
        const reacted = time.tickToMs(simTick - u.aiWarningTick) >= reaction;
        const danger = planarDistance(pos, hazard.center) < hazard.radius + SOUL_AI.dangerMargin;
        return reacted && danger ? this.#dodgeWarning(u, hazard, walkEscape, dashEscape) : null;
    }

    #addSeparation(u, pos, desired) {
        const { units, isSoulEmerging, soulNeighbor } = this.#scratch;
        // Local separation is steering, not teleportation. Existing physical collision remains.
        for (const other of units) {
            if (other === u || other.hp <= 0 || isSoulEmerging(other)) continue;
            const otherPos = other.root.position;
            const dx = pos.x - otherPos.x;
            const dz = pos.z - otherPos.z;
            if (Math.abs(dx) > SOUL_AI.spacing || Math.abs(dz) > SOUL_AI.spacing) continue;
            const delta = soulNeighbor.set(dx, 0, dz);
            const d = delta.length();
            if (d >= SOUL_AI.spacing) continue;
            if (d < 0.001) delta.set(fixedMath.cos(u.id * 2.4), 0, fixedMath.sin(u.id * 2.4));
            else delta.multiplyScalar(1 / d);
            desired.addScaledVector(delta, (1 - d / SOUL_AI.spacing) * 1.1);
        }
    }

    #chooseHeading(u, pos, desired, hazard, inner, outer) {
        const {
            soulBest,
            soulHeading,
            soulEndpoint,
            clampArena,
            planarDistance,
            nearestBody,
            combat,
        } = this.#scratch;
        // Pick a legal nearby heading, refusing to step into a telegraphed hit area from outside.
        // The band is a preference: it cannot override an escape or force a soul outside the arena.
        if (desired.lengthSq() < 0.0001) return soulBest.set(0, 0, 0);
        const strength = Math.min(1, desired.length());
        desired.normalize();
        const look = u.moveSpeed * SOUL_AI.steerLookAheadSec * strength;
        const yaw = fixedMath.atan2(desired.z, desired.x),
            currentDanger = hazard ? planarDistance(pos, hazard.center) - hazard.radius : Infinity;
        const best = soulBest.set(0, 0, 0);
        let bestScore = -Infinity;
        for (let i = 0; i < 12; i++) {
            const a = yaw + (i * Math.PI * 2) / 12;
            const dir = soulHeading.set(fixedMath.cos(a), 0, fixedMath.sin(a));
            const end = clampArena(soulEndpoint.copy(pos).addScaledVector(dir, look));
            const alignment = desired.dot(dir) * 2;
            const shortfall = (look - planarDistance(pos, end)) * 1.5;
            // Both remaining penalties are nonnegative. Ties keep the first heading.
            if (alignment - shortfall <= bestScore) continue;
            if (hazard && currentDanger >= 0 && planarDistance(end, hazard.center) < hazard.radius)
                continue;
            const dist = planarDistance(end, nearestBody(end));
            const rangeError = Math.max(0, inner - dist, dist - outer);
            const score =
                alignment -
                rangeError * 0.8 -
                shortfall -
                Math.max(0, combat.bossRadius + 0.35 - dist) * 5;
            if (score > bestScore) {
                bestScore = score;
                best.copy(dir).multiplyScalar(strength);
            }
        }
        return best;
    }

    #keepRange(u, pos, hazard) {
        const { nearestBody, soulDesired, soulStrafe, clamp } = this.#scratch;
        const target = nearestBody(pos);
        const toBoss = soulDesired.set(target.x - pos.x, 0, target.z - pos.z);
        const distance = toBoss.length();
        if (distance < 0.001) toBoss.set(fixedMath.cos(u.id * 2.4), 0, fixedMath.sin(u.id * 2.4));
        else toBoss.normalize();
        const inner = u.attackRange * SOUL_AI.rangeMinRatio,
            outer = u.attackRange * SOUL_AI.rangeMaxRatio;
        const strafe = soulStrafe.set(-toBoss.z * u.strafeSign, 0, toBoss.x * u.strafeSign);
        const radial =
            distance > outer
                ? 1
                : distance < inner
                  ? -1
                  : clamp((distance - u.preferredRange) / 2, -0.45, 0.45);
        const desired = toBoss
            .multiplyScalar(radial)
            .addScaledVector(strafe, SOUL_AI.orbitStrength);
        this.#addSeparation(u, pos, desired);
        return this.#chooseHeading(u, pos, desired, hazard, inner, outer);
    }

    direction(u) {
        const { boss, dungeon, isSoulEmerging, currentSoulHazard } = this.#scratch;
        if (dungeon?.active) return this.#dungeonDirection(u);
        if (boss.hp <= 0 || isSoulEmerging(u) || u.dashRemaining > 0)
            return this.#scratch.soulBest.set(0, 0, 0);
        const pos = u.root.position;
        const hazard = currentSoulHazard(pos);
        const escape =
            hazard && this.#respondToHazard(u, pos, hazard, this.#walkEscape, this.#dashEscape);
        return escape || this.#keepRange(u, pos, hazard);
    }
}

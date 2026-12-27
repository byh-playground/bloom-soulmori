import { CastVariation } from './pattern-variants.js';
import { ExpeditionContact } from './expedition.js';

export class RaidBossCasts {
    #options;
    #ledger;
    constructor(options, ledger) {
        this.#options = options;
        this.#ledger = ledger;
    }
    static #chargeDestination(
        { combat, planarDistance, toward },
        origin,
        direction,
        distance,
        radius,
        point,
    ) {
        point.copy(
            ExpeditionContact.chargeEnd(
                origin,
                direction,
                combat.bossEdge,
                combat.leapReach,
                distance,
                radius,
            ),
        );
        if (planarDistance(origin, point) > 0) direction.copy(toward(origin, point)).normalize();
    }

    static aim(options, kind, target, p) {
        const { THREE, boss, toward, planarDistance, clamp, combat, charge } = options;
        const origin = boss.root.position.clone();
        origin.y = 0;
        const targetPos = target
            ? target.root.position
            : origin.clone().add(new THREE.Vector3(0, 0, 1));
        const direction = toward(origin, targetPos);
        if (direction.lengthSq() < 0.001) direction.set(0, 0, 1);
        direction.normalize();
        const distance = planarDistance(origin, targetPos);
        let point = origin.clone();
        if (kind === 'SLAM')
            point.addScaledVector(direction, clamp(distance, combat.bossRadius + 0.5, 5.8));
        if (kind === 'LEAP') {
            if (charge) {
                RaidBossCasts.#chargeDestination(
                    options,
                    origin,
                    direction,
                    distance,
                    p.radius,
                    point,
                );
            } else point.addScaledVector(direction, Math.min(distance, combat.leapReach));
        }
        if (kind === 'BOLT') point.copy(targetPos);
        const edge = kind === 'LEAP' ? combat.bossEdge : combat.arenaEdge;
        point.x = clamp(point.x, -edge, edge);
        point.z = clamp(point.z, -edge, edge);
        point.y = 0;
        return { origin, point, direction };
    }

    showWarning(action) {
        const { boss, telegraph, wave } = this.#options;
        const pattern = action.pattern;
        if (action.kind === 'BOLT') {
            telegraph.visible = false;
            return;
        }
        const center = ['SLAM', 'LEAP'].includes(action.kind) ? action.point : boss.root.position;
        telegraph.visible = true;
        telegraph.position.set(center.x, 0.075, center.z);
        const radius =
            pattern.radius +
            (wave && action.kind === 'SPIN' ? ExpeditionContact.WAVE_HALF_WIDTH : 0);
        telegraph.scale.set(radius, 1, radius);
    }

    // Previewing reach must not consume a draw when a move is out of range.
    nextPattern(kind) {
        const { boss, combat } = this.#options;
        const roll = CastVariation.nextRoll(
            boss.patternSeed,
            this.#ledger.id() + 1,
            boss.lastRoll[kind],
        );
        return { roll, pattern: CastVariation.resolvePattern(combat.bossPatterns[kind], roll) };
    }
    beginBossPattern(kind, target, rising = false) {
        const options = this.#options;
        const { boss, cue, sweepWind } = options;
        if (boss.hp <= 0) return false;
        const { roll, pattern: p } = this.nextPattern(kind);
        boss.beginCast(kind, roll, p, rising, options, target, this.#ledger, () =>
            RaidBossCasts.aim(options, kind, target, p),
        );
        cue('warning');
        sweepWind.visible = false;
        this.showWarning(boss.action);
        return true;
    }
}

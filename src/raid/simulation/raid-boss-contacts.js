import { deterministicMath as fixedMath } from '../../vendor/gamekit/deterministic.js';
import { ExpeditionContact } from './expedition.js';

export class BossContacts {
    #ports;
    constructor(ports) {
        this.#ports = ports;
    }
    hitSweptArms(action, prevYaw, nextYaw) {
        const { boss, livingUnits, hitUnit, planarDistance, wrapAngle, sweptWindInterval } =
            this.#ports;
        const p = action.pattern,
            { middle, halfAngle } = sweptWindInterval(prevYaw, nextYaw);
        for (const u of livingUnits()) {
            if (
                action.hitIds.has(u.id) ||
                u.root.position.y > 2.25 ||
                planarDistance(u.root.position, boss.root.position) > p.radius
            )
                continue;
            const angle = fixedMath.atan2(
                u.root.position.x - boss.root.position.x,
                u.root.position.z - boss.root.position.z,
            );
            const tolerance = halfAngle;
            if (
                Math.abs(wrapAngle(angle - (middle + Math.PI / 2))) > tolerance &&
                Math.abs(wrapAngle(angle - (middle - Math.PI / 2))) > tolerance
            )
                continue;
            if (
                hitUnit(
                    u,
                    p.damage,
                    boss.root.position,
                    p.knockback,
                    p.lift,
                    action.kind === 'SPIN' ? 0.5 : 0.18,
                )
            ) {
                action.hitIds.add(u.id);
            }
        }
    }

    nearestUnit() {
        const { boss, livingUnits, planarDistance } = this.#ports;
        let best = null,
            dist = Infinity;
        for (const u of livingUnits()) {
            const d = planarDistance(boss.root.position, u.root.position);
            if (d < dist) {
                best = u;
                dist = d;
            }
        }
        return { unit: best, dist };
    }

    hitCharge(action, p, old, t, second = false) {
        const { boss, livingUnits, secondBoar, hitUnit } = this.#ports;
        const from = ExpeditionContact.chargeProgress(p, old, second),
            to = ExpeditionContact.chargeProgress(p, t, second);
        if (to <= from) return;
        const start = second ? ExpeditionContact.twinPoint(action.origin) : action.origin;
        const end = second ? ExpeditionContact.twinPoint(action.point) : action.point;
        const source = second ? secondBoar() : boss.root.position;
        for (const u of livingUnits()) {
            if (
                action.hitIds.has(u.id) ||
                u.root.position.y > 2.5 ||
                !ExpeditionContact.chargeTouches(u.root.position, start, end, p, from, to)
            )
                continue;
            // Crossing the moving front during a dash consumes this cast for that
            // unit. Its trailing edge must not undo a successful dodge.
            if (hitUnit(u, p.damage, source, p.knockback, p.lift) || u.dashRemaining > 0)
                action.hitIds.add(u.id);
        }
    }

    hitBossArea(action, point, radius, tangent = 0) {
        const { boss, livingUnits, planarDistance, hitUnit } = this.#ports;
        const p = action.pattern;
        for (const u of livingUnits()) {
            if (
                action.hitIds.has(u.id) ||
                planarDistance(u.root.position, point) > radius ||
                u.root.position.y > 2.5
            )
                continue;
            if (
                hitUnit(
                    u,
                    p.damage,
                    ['SLAM', 'LEAP', 'BOLT'].includes(action.kind) ? point : boss.root.position,
                    p.knockback,
                    p.lift,
                    tangent,
                )
            )
                action.hitIds.add(u.id);
        }
    }
}
// Real mount callback port boundary during consumer migration.

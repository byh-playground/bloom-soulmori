import { deterministicMath as fixedMath } from '../../vendor/gamekit/deterministic.js';
import { ExpeditionContact } from './expedition.js';

export class VolleyPattern {
    // Every landing is determined when the warning starts. Times are fractions of
    // this cast's min/max-resolved active window, never independent wall clocks.
    static createVolley(form, action, arenaEdge) {
        const {
            origin,
            point,
            yaw,
            pattern: { radius },
            secondaryPoint,
        } = action;
        const dx = fixedMath.sin(yaw),
            dz = fixedMath.cos(yaw);
        function offset(forward, side) {
            const p = point.clone();
            p.x += radius * (dx * forward + dz * side);
            p.z += radius * (dz * forward - dx * side);
            return p;
        }
        function shot(target, scale = 1, impact = 1, launch = 0, start = origin) {
            return { point: target, start, radius: radius * scale, launch, impact };
        }
        // Select one of two mirrored landings without squeezing both circles
        // into a corner when the target is standing at the edge of the arena.
        function inward(a, b) {
            const inside = (p) => Math.max(Math.abs(p.x), Math.abs(p.z)) <= arenaEdge;
            if (inside(a)) return a;
            if (inside(b)) return b;
            // Near a corner both sides may miss the island. Keep the separation
            // by turning the secondary impact towards the centre.
            return point
                .clone()
                .multiplyScalar(
                    1 - Math.min(1, (1.16 * radius) / fixedMath.hypot(point.x, point.z)),
                );
        }
        switch (form) {
            case 'bear':
                return [shot(point)];
            case 'boar': {
                const bounce = inward(offset(1.16, 0), offset(-1.16, 0));
                return [shot(point, 1, 0.66), shot(bounce, 0.62, 1, 0.66, point)];
            }
            case 'toad':
                return [
                    shot(point),
                    shot(offset(-0.24, -1.16), 0.62),
                    shot(offset(-0.24, 1.16), 0.62),
                ];
            case 'wyvern':
                return [
                    shot(offset(-1.16, 0), 0.58, 0.55),
                    shot(point, 1, 0.78, 0.23),
                    shot(offset(1.16, 0), 0.58, 1, 0.45),
                ];
            case 'twins': {
                const other = secondaryPoint ?? inward(offset(0, 1.16), offset(0, -1.16));
                return [
                    shot(point, 1, 0.68),
                    shot(other, 1, 1, 0.32, ExpeditionContact.twinPoint(origin)),
                ];
            }
            case 'storm':
                return [
                    shot(point, 1, 0.56),
                    ...[
                        [1, 1],
                        [-1, -1],
                        [1, -1],
                        [-1, 1],
                    ].map(([x, z]) => {
                        const p = point.clone();
                        // World diagonals are horizontal/vertical in the raid camera.
                        p.x += x * radius * 1.22 * Math.SQRT1_2;
                        p.z += z * radius * 1.22 * Math.SQRT1_2;
                        return shot(p, 0.54, 1, 0.56);
                    }),
                ];
            default:
                throw Error('알 수 없는 원거리 공격');
        }
    }
    // Check the most threatening remaining landing at each soul's own position.
    static volleyHazard(action, pos, remainingMs) {
        const { pattern, phase, volley } = action;
        const active = phase === 'ACTIVE';
        let best = null,
            nearest = Infinity;
        for (const shot of volley) {
            const flight = pattern.activeMs * shot.impact;
            const until = active ? remainingMs - pattern.activeMs + flight : remainingMs + flight;
            if (until <= 0) continue;
            const clearance = pos
                ? fixedMath.hypot(pos.x - shot.point.x, pos.z - shot.point.z) - shot.radius
                : 0;
            if (clearance < nearest) {
                nearest = clearance;
                best = {
                    id: action.id,
                    center: shot.point,
                    radius: shot.radius,
                    until,
                    sweep: false,
                    active,
                };
            }
        }
        return best;
    }
}

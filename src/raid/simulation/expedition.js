import { deterministicMath as fixedMath } from '../../vendor/gamekit/deterministic.js';
// Derived from the same cast and world pose on every replica. No second RNG or clock.
export class ExpeditionTactics {
    static expeditionPattern(form, count, close, enraged) {
        if (form === 'bear') return null;
        if (form === 'twins') return count % 2 === 0 ? 'LEAP' : 'BOLT';
        const moves = {
            boar: ['LEAP', 'BOLT', close ? 'SLAM' : 'LEAP', 'SWEEP'],
            toad: ['SPIN', 'LEAP', 'SLAM', 'BOLT'],
            wyvern: ['LEAP', 'SWEEP', 'BOLT', enraged ? 'LEAP' : 'SWEEP'],
            storm: [
                'BOLT',
                'SPIN',
                'LEAP',
                close ? 'SLAM' : 'BOLT',
                'SWEEP',
                enraged ? 'SPIN' : 'LEAP',
            ],
        }[form];
        return moves[count % moves.length];
    }

    // The cursor is part of the checkpoint (basicCount). It advances only for
    // aimed attacks, so an alternating area skill cannot skip every second body.
    static raidTarget(players, cursor) {
        const alive = Array.from(players).filter((body) => body.hp > 0);
        const exposed = alive.filter((body) => !body.impactProtection);
        const candidates = exposed.length ? exposed : alive;
        if (!candidates.length) return null;
        candidates.sort((a, b) => a.id - b.id);
        return candidates.find((body) => body.id >= cursor) ?? candidates[0];
    }

    // Sweep the moving contact stripe between consecutive simulation samples.
    // A wide lane still admits a short dash through the oncoming front.
}
export class ExpeditionContact {
    static chargeTouches(pos, start, end, pattern, from, to) {
        const dx = end.x - start.x,
            dz = end.z - start.z;
        const length = fixedMath.hypot(dx, dz);
        const x = pos.x - start.x,
            z = pos.z - start.z;
        if (length < 1e-6) return fixedMath.hypot(x, z) <= pattern.depth;
        const along = (x * dx + z * dz) / length;
        const across = Math.abs(x * dz - z * dx) / length;
        return (
            across <= pattern.radius &&
            along >= from * length - pattern.depth &&
            along <= to * length + pattern.depth
        );
    }

    // Rotate a quarter turn so both twins take independent lanes with shared timing and health.
    static twinPoint(p) {
        return p.clone().set(p.z, p.y, -p.x);
    }

    static chargeProgress(pattern, t, second = false) {
        return Math.min(
            1,
            Math.max(
                0,
                (pattern.activeMs * t - (second ? pattern.delayMs : 0)) /
                    (pattern.activeMs - pattern.delayMs),
            ),
        );
    }
    static closestLane(pos, start, end) {
        const dx = end.x - start.x,
            dz = end.z - start.z;
        const fraction =
            ((pos.x - start.x) * dx + (pos.z - start.z) * dz) / (dx * dx + dz * dz || 1);
        return start.clone().lerp(end, Math.max(0, Math.min(1, fraction)));
    }
    static chargeEnd(origin, direction, edge, reach, distance, overshoot) {
        // A player can stand beyond the boss's travel boundary. Aim at their
        // nearest legal position first so an outward component doesn't pin the charge.
        if (distance > 0) {
            const aim = origin.clone().addScaledVector(direction, distance);
            aim.x = Math.max(-edge, Math.min(edge, aim.x));
            aim.z = Math.max(-edge, Math.min(edge, aim.z));
            const path = aim.sub(origin);
            if (path.lengthSq() < 0.01) path.copy(origin).multiplyScalar(-1);
            if (path.lengthSq() > 0) direction = path.normalize();
        }
        // Continue through the locked position, just as a landing disk covers
        // the ground beyond its centre. Never retarget after the warning starts.
        let length = Math.max(reach, distance + overshoot);
        for (const axis of ['x', 'z']) {
            const component = direction[axis];
            if (Math.abs(component) > 1e-6)
                length = Math.min(length, (Math.sign(component) * edge - origin[axis]) / component);
        }
        return origin.clone().addScaledVector(direction, Math.max(0, length));
    }

    static get WAVE_HALF_WIDTH() {
        return 0.52;
    }

    static waveTouches(distance, previous, progress, radius) {
        return (
            distance >= previous * radius - ExpeditionContact.WAVE_HALF_WIDTH &&
            distance <= progress * radius + ExpeditionContact.WAVE_HALF_WIDTH
        );
    }
}

import { time } from './rules.js';
import { ExpeditionContact } from './expedition.js';
import { VolleyPattern } from './volley.js';

export class SoulHazard {
    static #chargeHazard({ boss, twins, secondBoar, planarDistance }, a, p, pos) {
        let center = ExpeditionContact.closestLane(pos, boss.root.position, a.point);
        if (twins) {
            const other = ExpeditionContact.closestLane(
                pos,
                secondBoar(),
                ExpeditionContact.twinPoint(a.point),
            );
            if (planarDistance(pos, other) < planarDistance(pos, center)) center = other;
        }
        return {
            id: a.id,
            center,
            radius: p.radius,
            until: a.phase === 'WINDUP' ? time.remainingMs(a.clock) : 0,
            sweep: true,
            active: a.phase === 'ACTIVE',
        };
    }

    static #waveHazard({ planarDistance }, a, p, pos) {
        const progress =
            a.phase === 'ACTIVE' ? time.elapsedMs(a.clock, p.activeMs) / p.activeMs : 0;
        const radius = p.radius * progress;
        const distance = planarDistance(pos, a.origin);
        if (distance < radius - ExpeditionContact.WAVE_HALF_WIDTH || distance > radius + 3.2)
            return null;
        return {
            id: a.id,
            center: a.origin,
            radius: radius + 3.2,
            until: 0,
            sweep: true,
            active: true,
        };
    }

    static #singleBossHazard(boss, a, p) {
        const sweep = a.kind === 'SPIN' || a.kind === 'SWEEP';
        if (!sweep && a.landed) return null;
        let until = time.remainingMs(a.clock);
        if (a.phase === 'WINDUP' && !sweep)
            until += a.kind === 'SLAM' ? p.activeMs * 0.38 : p.activeMs;
        if (a.phase === 'ACTIVE' && a.kind === 'SLAM')
            until = Math.max(0, until - p.activeMs * 0.62);
        return {
            id: a.id,
            center: sweep ? boss.root.position : a.point,
            radius: p.radius,
            until,
            sweep,
            active: a.phase === 'ACTIVE',
        };
    }

    #options;
    constructor(options) {
        this.#options = options;
    }
    // Contacts and warning markers use the same centers, lane widths and clocks.
    currentSoulHazard(pos) {
        const options = this.#options;
        const { boss, charge, wave } = options;
        const a = boss.action;
        if (!a || a.phase === 'RECOVER' || boss.hp <= 0) return null;
        const p = a.pattern;
        if (a.kind === 'BOLT') return VolleyPattern.volleyHazard(a, pos, time.remainingMs(a.clock));
        if (charge && a.kind === 'LEAP' && pos) return SoulHazard.#chargeHazard(options, a, p, pos);
        if (wave && a.kind === 'SPIN' && pos) return SoulHazard.#waveHazard(options, a, p, pos);
        return SoulHazard.#singleBossHazard(boss, a, p);
    }
}

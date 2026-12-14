import { chargeProgress, twinPoint } from './expedition.js';
import { time } from './rules.js';

export function createRaidBossTargets({ boss, twins, planarDistance }) {
    function secondBoar() {
        const a = boss.action;
        if (a?.kind !== 'LEAP' || a.phase !== 'ACTIVE') return twinPoint(boss.root.position);
        const p = a.pattern;
        const t = time.elapsedMs(a.clock, p.activeMs) / p.activeMs;
        return twinPoint(a.origin.clone().lerp(a.point, chargeProgress(p, t, true)));
    }

    function nearestBody(pos) {
        const primary = boss.root.position;
        if (!twins) return primary;
        const other = secondBoar();
        return planarDistance(pos, other) < planarDistance(pos, primary) ? other : primary;
    }

    return { secondBoar, nearestBody };
}

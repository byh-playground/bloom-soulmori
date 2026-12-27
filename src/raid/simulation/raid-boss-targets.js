import { ExpeditionContact } from './expedition.js';
import { time } from './rules.js';

export function createRaidBossTargets({ boss, twins, planarDistance }) {
    function secondBoar() {
        const a = boss.action;
        if (a?.kind !== 'LEAP' || a.phase !== 'ACTIVE')
            return ExpeditionContact.twinPoint(boss.root.position);
        const p = a.pattern;
        const t = time.elapsedMs(a.clock, p.activeMs) / p.activeMs;
        return ExpeditionContact.twinPoint(
            a.origin.clone().lerp(a.point, ExpeditionContact.chargeProgress(p, t, true)),
        );
    }

    function nearestBody(pos) {
        const primary = boss.root.position;
        if (!twins) return primary;
        const other = secondBoar();
        return planarDistance(pos, other) < planarDistance(pos, primary) ? other : primary;
    }

    return { secondBoar, nearestBody };
}

import { ExpeditionContact } from './expedition.js';
import { time } from './rules.js';

export class RaidBossTargets {
    #ports;
    constructor(ports) {
        this.#ports = ports;
    }
    secondBoar() {
        const { boss } = this.#ports;
        const a = boss.action;
        if (a?.kind !== 'LEAP' || a.phase !== 'ACTIVE')
            return ExpeditionContact.twinPoint(boss.root.position);
        const p = a.pattern;
        const t = time.elapsedMs(a.clock, p.activeMs) / p.activeMs;
        return ExpeditionContact.twinPoint(
            a.origin.clone().lerp(a.point, ExpeditionContact.chargeProgress(p, t, true)),
        );
    }

    nearestBody(pos) {
        const { boss, twins, planarDistance } = this.#ports;
        const primary = boss.root.position;
        if (!twins) return primary;
        const other = this.secondBoar();
        return planarDistance(pos, other) < planarDistance(pos, primary) ? other : primary;
    }
}

import { deterministicMath as fixedMath } from '../../vendor/gamekit/deterministic.js';
import { DUNGEON } from './rules.js';

export class RaidCrowd {
    #context;
    constructor(context) {
        this.#context = context;
    }
    #pushAwayFromBoss(a, p) {
        const { dungeon, boss, nearestBody, combat } = this.#context;
        if (dungeon?.active || !(boss.hp > 0 && boss.root.position.y < 1.0)) return;
        const b = nearestBody(p),
            dx = p.x - b.x,
            dz = p.z - b.z,
            d = fixedMath.hypot(dx, dz),
            min = combat.bossRadius + 0.35;
        if (d < min) {
            const angle = d > 1e-5 ? fixedMath.atan2(dz, dx) : a.id * 2.4;
            a.setPlanar(b.x + fixedMath.cos(angle) * min, b.z + fixedMath.sin(angle) * min);
        }
    }

    #pushPair(a, b, unitGap, pairIndex) {
        const p = a.root.position,
            q = b.root.position;
        const dx = q.x - p.x,
            dz = q.z - p.z;
        if (Math.abs(dx) > unitGap || Math.abs(dz) > unitGap) return;
        const d = fixedMath.hypot(dx, dz);
        if (d >= unitGap) return;
        const angle = d > 1e-5 ? fixedMath.atan2(dz, dx) : pairIndex * 2.4,
            push = (unitGap - d) * 0.5;
        const pushX = fixedMath.cos(angle) * push;
        const pushZ = fixedMath.sin(angle) * push;
        a.translatePlanar(-pushX, -pushZ);
        b.translatePlanar(pushX, pushZ);
    }

    resolve() {
        const { units, isSoulEmerging, livingUnits, combat, clamp } = this.#context;
        const unitGap = 0.88;
        for (let i = 0; i < units.length; i++) {
            const a = units[i];
            if (a.hp <= 0 || a.airborne || isSoulEmerging(a)) continue;
            const p = a.root.position;
            this.#pushAwayFromBoss(a, p);
            if (a.dashRemaining > 0) continue;
            for (let j = i + 1; j < units.length; j++) {
                const b = units[j];
                if (b.hp <= 0 || b.airborne || b.dashRemaining > 0 || isSoulEmerging(b)) continue;
                this.#pushPair(a, b, unitGap, i + j);
            }
        }
        for (const u of livingUnits()) {
            u.confine(combat.arenaEdge, clamp);
        }
    }
}
export class RaidSoulRescue {
    #players;
    #planarDistance;
    #revive;
    constructor({ players, planarDistance, revivePlayer }) {
        this.#players = players;
        this.#planarDistance = planarDistance;
        this.#revive = revivePlayer;
    }
    #hasRescuer(fallen) {
        const players = this.#players,
            planarDistance = this.#planarDistance;
        for (const helper of players.values()) {
            if (
                helper === fallen ||
                !helper.isPlayer ||
                helper.hp <= 0 ||
                helper.offline ||
                helper.participant.phase !== 'alive'
            )
                continue;
            if (planarDistance(helper.root.position, fallen.deathOrigin) <= DUNGEON.rescueRadius)
                return true;
        }
        return false;
    }

    // Accumulate once per soul and tick, regardless of helper count. Apply
    // rescues together so a newly returned body cannot help on the same tick.
    advance(simTick) {
        const players = this.#players;
        let ready;
        for (const fallen of players.values()) {
            if (
                fallen.participant.phase !== 'eliminated' ||
                !fallen.deathOrigin ||
                fallen.deathTick === simTick
            )
                continue;
            const assisted = this.#hasRescuer(fallen);
            if (fallen.participant.advanceRescue(assisted)) (ready ??= []).push(fallen);
        }
        if (ready) for (const body of ready) this.#revive(body);
    }
}

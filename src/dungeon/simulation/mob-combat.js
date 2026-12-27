import { deterministicMath as fixedMath } from '../../vendor/gamekit/deterministic.js';
import { ROSTER } from './mob-rules.js';

export class MobContact {
    static reached(age, duration) {
        return age + 1e-9 >= duration;
    }
    static mobDistance(a, b) {
        return fixedMath.hypot(a.x - b.x, a.z - b.z);
    }
    static clamp(n, min, max) {
        return Math.min(max, Math.max(min, n));
    }
    static edgeDistance(p, direction, edge) {
        const axis = (position, delta) =>
            delta === 0 ? Infinity : ((delta > 0 ? edge : -edge) - position) / delta;
        return Math.max(0, Math.min(axis(p.x, direction.x), axis(p.z, direction.z)));
    }
    static nearestTravelPoint(out, point, start, end) {
        const dx = end.x - start.x;
        const dz = end.z - start.z;
        const span = dx * dx + dz * dz;
        if (!span) return out.copy(end);
        const t = MobContact.clamp(
            ((point.x - start.x) * dx + (point.z - start.z) * dz) / span,
            0,
            1,
        );
        return out.lerpVectors(start, end, t);
    }
}

export class DungeonMobCombat {
    #cursor;
    #previousPosition;
    #contactPosition;
    #aim;
    #startBolt;

    constructor(THREE, { startBolt }) {
        this.#cursor = new THREE.Vector3();
        this.#previousPosition = new THREE.Vector3();
        this.#contactPosition = new THREE.Vector3();
        this.#aim = new THREE.Vector3();
        this.#startBolt = startBolt;
    }

    #hitThreat(m, units, hit, radius, directional, start = null) {
        for (const unit of units) {
            if (unit.hp <= 0 || m.hasStruck(unit.id)) continue;
            const contact = start
                ? MobContact.nearestTravelPoint(
                      this.#contactPosition,
                      unit.root.position,
                      start,
                      m.root.position,
                  )
                : m.root.position;
            const delta = this.#cursor.copy(unit.root.position).sub(contact);
            if (fixedMath.hypot(delta.x, delta.z) > radius || unit.root.position.y > 1.75) continue;
            if (directional && delta.x * m.dir.x + delta.z * m.dir.z < 0) continue;
            m.markStruck(unit.id);
            hit(unit, m.spec.damage, contact, 2, 0);
        }
    }

    #advanceWindup(m, living, hit) {
        if (!m.finishWindup()) return;
        if (m.kind === 'beetle') return;
        if (m.kind === 'mushroom') {
            this.#startBolt(m);
            return;
        }
        if (m.kind === 'lantern') {
            m.showWarning();
        }
        this.#hitThreat(m, living, hit, m.spec.radius, m.kind !== 'lantern');
    }

    #advanceRush(m, dt, living, hit) {
        const reachedWall = m.advanceRush(dt, this.#previousPosition);
        this.#hitThreat(m, living, hit, m.spec.radius, true, this.#previousPosition);
        m.finishRushIfNeeded(reachedWall);
    }

    #advanceIdle(m, dt, living) {
        if (!living.length) return;
        const p = m.root.position;
        let target = living[0];
        let gap = MobContact.mobDistance(p, target.root.position);
        for (const u of living) {
            const near = MobContact.mobDistance(p, u.root.position);
            if (near < gap) {
                gap = near;
                target = u;
            }
        }
        this.#aim.copy(target.root.position).sub(p).setY(0);
        m.aimAt(this.#aim);
        if (gap <= m.spec.range && m.cooldown <= 0) m.beginWindup();
        else if (gap > m.spec.range * 0.77 && m.spec.speed) m.moveTowards(dt);
    }

    advance(m, dt, living, hit) {
        // Preserve the pre-step lock as a windup may finish during this tick.
        const locked = m.beginCombatTick(dt);
        switch (m.phase) {
            case 'windup':
                this.#advanceWindup(m, living, hit);
                break;
            case 'rush':
                this.#advanceRush(m, dt, living, hit);
                break;
            case 'recover':
                m.advanceRecover();
                break;
            default:
                this.#advanceIdle(m, dt, living);
        }
        m.confine();
        return locked || m.warn.visible;
    }

    advanceBolt(bolt, dt, living, hit) {
        this.#previousPosition.copy(bolt.mesh.position);
        bolt.advance(dt);
        const player = living.find((u) => this.#boltHits(u, bolt.mesh.position));
        if (player) hit(player, bolt.damage, this.#contactPosition, 2, 0);
        return Boolean(player) || bolt.expired;
    }

    #boltHits(unit, end) {
        if (!(unit.root.position.y < 1.48)) return false;
        const point = unit.root.position;
        return (
            MobContact.mobDistance(
                point,
                MobContact.nearestTravelPoint(
                    this.#contactPosition,
                    point,
                    this.#previousPosition,
                    end,
                ),
            ) <= ROSTER.mushroom.radius
        );
    }
}

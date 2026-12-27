import { deterministicMath as fixedMath } from '../../vendor/gamekit/deterministic.js';
import { ROOM_EDGE } from './route.js';
import { BETWEEN_CASTS, MOB_EDGE, ROSTER } from './mob-rules.js';
import { time } from '../../raid/simulation/rules.js';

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
    #warnAt;
    #startBolt;

    constructor(THREE, { warnAt, startBolt }) {
        this.#cursor = new THREE.Vector3();
        this.#previousPosition = new THREE.Vector3();
        this.#contactPosition = new THREE.Vector3();
        this.#aim = new THREE.Vector3();
        this.#warnAt = warnAt;
        this.#startBolt = startBolt;
    }

    #hitThreat(m, units, hit, radius, directional, start = null) {
        for (const unit of units) {
            if (unit.hp <= 0 || m.struck.has(unit.id)) continue;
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
            m.struck.add(unit.id);
            hit(unit, m.spec.damage, contact, 2, 0);
        }
    }

    #advanceWindup(m, living, hit) {
        m.warn.visible = true;
        if (!MobContact.reached(m.age, m.spec.tell)) return;
        m.warn.visible = false;
        m.phase = m.kind === 'beetle' ? 'rush' : 'recover';
        m.age = 0;
        if (m.kind === 'beetle') return;
        if (m.kind === 'mushroom') {
            this.#startBolt(m);
            return;
        }
        if (m.kind === 'lantern') {
            m.warn.visible = true;
            this.#warnAt(m);
        }
        this.#hitThreat(m, living, hit, m.spec.radius, m.kind !== 'lantern');
    }

    #advanceRush(m, dt, living, hit) {
        const p = m.root.position;
        const step = m.spec.rushSpeed * dt;
        const travel = Math.min(step, MobContact.edgeDistance(p, m.dir, MOB_EDGE));
        this.#previousPosition.copy(p);
        p.addScaledVector(m.dir, travel);
        m.walking = travel > 0;
        this.#hitThreat(m, living, hit, m.spec.radius, true, this.#previousPosition);
        if (travel < step || MobContact.reached(m.age, m.spec.rushTime)) {
            m.phase = 'recover';
            m.age = 0;
        }
    }

    #advanceRecover(m) {
        if (m.age >= 0.16) m.warn.visible = false;
        if (MobContact.reached(m.age, m.spec.recover)) {
            m.phase = 'idle';
            m.age = 0;
            m.cooldown = BETWEEN_CASTS + (m.id * time.stepMs) / 1000;
        }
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
        if (this.#aim.lengthSq() > 0.01) m.dir.copy(this.#aim).normalize();
        m.root.rotation.y = fixedMath.atan2(m.dir.x, m.dir.z);
        if (gap <= m.spec.range && m.cooldown <= 0) {
            m.phase = 'windup';
            m.age = 0;
            m.struck.clear();
            this.#warnAt(m);
            m.warn.visible = true;
        } else if (gap > m.spec.range * 0.77 && m.spec.speed) {
            m.velocity.copy(m.dir).multiplyScalar(m.spec.speed);
            p.addScaledVector(m.velocity, dt);
            m.walking = true;
        }
    }

    advance(m, dt, living, hit) {
        // Preserve the pre-step lock as a windup may finish during this tick.
        const locked = m.phase === 'windup' || m.phase === 'rush';
        m.age += dt;
        m.cooldown -= dt;
        m.walking = false;
        m.velocity.set(0, 0, 0);
        switch (m.phase) {
            case 'windup':
                this.#advanceWindup(m, living, hit);
                break;
            case 'rush':
                this.#advanceRush(m, dt, living, hit);
                break;
            case 'recover':
                this.#advanceRecover(m);
                break;
            default:
                this.#advanceIdle(m, dt, living);
        }
        const p = m.root.position;
        p.x = MobContact.clamp(p.x, -MOB_EDGE, MOB_EDGE);
        p.z = MobContact.clamp(p.z, -MOB_EDGE, MOB_EDGE);
        return locked || m.warn.visible;
    }

    advanceBolts(bolts, dt, living, hit, removeBolt) {
        for (let i = bolts.length - 1; i >= 0; i--) {
            const b = bolts[i];
            const p = b.mesh.position;
            b.age += dt;
            this.#previousPosition.copy(p);
            p.x += b.x * ROSTER.mushroom.boltSpeed * dt;
            p.z += b.z * ROSTER.mushroom.boltSpeed * dt;
            const player = living.find((u) => this.#boltHits(u, p));
            if (player) hit(player, b.damage, this.#contactPosition, 2, 0);
            if (player || b.age > 1.65 || Math.max(Math.abs(p.x), Math.abs(p.z)) > ROOM_EDGE) {
                removeBolt?.(b.mesh);
                bolts.splice(i, 1);
            }
        }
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

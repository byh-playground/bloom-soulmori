import { deterministicMath as fixedMath } from '../vendor/gamekit/deterministic.js';
import { DUNGEON } from './simulation/rules.js';
import { BASE } from '../progression/model.js';

class SoulRemnant {
    constructor(fields) {
        Object.assign(this, fields);
    }
    restore(saved) {
        this.group.position.fromArray(saved.position);
        this.vel.fromArray(saved.vel);
    }
    move(dt, simTimeMs) {
        // No lifetime: remnants stay recoverable for the whole dungeon.
        this.vel.y -= 18 * dt;
        this.group.position.addScaledVector(this.vel, dt);
        if (this.group.position.y < 0.75) {
            this.group.position.y = 0.75;
            this.vel.x *= fixedMath.exp(-9 * dt);
            this.vel.z *= fixedMath.exp(-9 * dt);
            this.vel.y = 0;
        }
        this.core.rotation.y += dt * 4.2;
        this.core.rotation.x += dt * 2.5;
        this.halo.rotation.y -= dt * 3.0;
        const bob = fixedMath.sin(simTimeMs * 0.008 + this.soul.id) * 0.14;
        this.core.position.y = bob;
        this.halo.position.y = -0.15 + bob;
    }

    collect({ planarDistance, toward, restoreSoul, readPlayer, cue }, owner, dt) {
        const profile = owner.participant.profile;
        const distance = planarDistance(owner.root.position, this.group.position);
        const dashing = owner.dashRemaining > 0;
        const pickupRadius = profile.pickup + (dashing ? 1.1 : 0);
        const magnetRadius = 5.5 + (profile.pickup - BASE.pickup);
        if (distance > 0.0001 && distance < magnetRadius) {
            const pull = toward(this.group.position, owner.root.position);
            const speed = dashing ? 15 : 8.5;
            this.group.position.addScaledVector(pull, Math.min(1, (dt * speed) / distance));
        }
        if (
            planarDistance(owner.root.position, this.group.position) <= pickupRadius &&
            restoreSoul(this, owner)
        ) {
            if (owner === readPlayer()) cue('soulRecover');
            return true;
        }
        return false;
    }
}
export class SoulRemnants {
    #THREE;
    #ports;
    #collectors = new Map();
    #collection;
    soulWisps = [];
    constructor(THREE, ports) {
        this.#THREE = THREE;
        this.#ports = ports;
        this.#collection = { ...ports, restoreSoul: (w, owner) => this.#restoreSoul(w, owner) };
    }
    removeWisp(wisp) {
        this.#ports.actors.removeEffect(wisp.group);
        this.#ports.effects.removeWisp(wisp);
    }

    detachForCheckpoint() {
        return new Map(this.soulWisps.splice(0).map((wisp) => [wisp.soul.id, wisp]));
    }
    removeOwned(owned) {
        for (let i = this.soulWisps.length - 1; i >= 0; i--) {
            const w = this.soulWisps[i];
            if (owned.has(w.soul)) {
                this.removeWisp(w);
                this.soulWisps.splice(i, 1);
            }
        }
    }
    restoreCheckpoint(records, packed, byId, oldWisps) {
        const wispRecord = {};
        for (const item of records) {
            const saved = packed ? packed.wisp(item, wispRecord) : item;
            const soul = byId.get(saved.soulId);
            if (!soul?.isUserSoul || soul.hp > 0) throw Error('잘못된 영혼 잔해');
            let wisp = oldWisps.get(saved.soulId);
            if (wisp?.soul === soul) {
                oldWisps.delete(saved.soulId);
                this.soulWisps.push(wisp);
            } else {
                this.spawnSoulWisp(soul);
                wisp = this.soulWisps.at(-1);
            }
            wisp.restore(saved);
        }
        for (const wisp of oldWisps.values()) this.removeWisp(wisp);
    }

    spawnSoulWisp(soul) {
        if (this.soulWisps.some((w) => w.soul === soul)) return;
        const g = new this.#THREE.Group();
        const { core, halo } = this.#ports.effects.makeWisp();
        halo.position.y = -0.15;
        g.add(core, halo);
        g.position.copy(soul.root.position);
        g.position.y = 0.9;
        this.#ports.actors.addEffect(this.#ports.scene, g);
        const a = soul.id * 2.399963 + soul.participant.deaths;
        this.soulWisps.push(
            new SoulRemnant({
                group: g,
                core,
                halo,
                soul,
                vel: new this.#THREE.Vector3(fixedMath.cos(a) * 3.0, 5.8, fixedMath.sin(a) * 3.0),
            }),
        );
    }

    #restoreSoul(wisp, owner) {
        const index = this.soulWisps.indexOf(wisp);
        const soul = wisp.soul;
        if (
            index < 0 ||
            soul.hp > 0 ||
            !soul.isUserSoul ||
            !owner.isPlayer ||
            owner.id !== soul.ownerId ||
            owner.hp <= 0 ||
            owner.offline
        )
            return false;
        // Restore the SAME entity; no extra army member or new ID on collection.
        this.soulWisps.splice(index, 1);
        soul.reformAtWisp(
            wisp.group.position,
            DUNGEON.soulHp,
            this.#ports.resetArcherAction,
            this.#ports.beginEmergence,
        );
        this.removeWisp(wisp);
        this.#ports.spawnSoulBurst(
            soul.root.position,
            owner === this.#ports.readPlayer() ? '내 영혼 복귀!' : null,
        );
        return true;
    }

    restoreOwnedSouls(owner) {
        for (const wisp of [...this.soulWisps]) {
            if (wisp.soul.ownerId === owner.id) this.#restoreSoul(wisp, owner);
        }
    }

    advanceSoulRemnants(dt, simTimeMs) {
        this.#collectors.clear();
        if (!this.soulWisps.length) return;
        for (const body of this.#ports.players().values()) {
            if (body.hp > 0 && !body.offline) this.#collectors.set(body.id, body);
        }
        for (let i = this.soulWisps.length - 1; i >= 0; i--) {
            const w = this.soulWisps[i];
            w.move(dt, simTimeMs);
            // Only the living owner attracts and collects ordinary remnants.
            // The controlled body is viewer-specific, so resolve by simulation ID.
            const owner = this.#collectors.get(w.soul.ownerId);
            if (owner && w.collect(this.#collection, owner, dt)) continue;
            w.group.position.x = this.#ports.clamp(
                w.group.position.x,
                -this.#ports.combat.arenaEdge,
                this.#ports.combat.arenaEdge,
            );
            w.group.position.z = this.#ports.clamp(
                w.group.position.z,
                -this.#ports.combat.arenaEdge,
                this.#ports.combat.arenaEdge,
            );
        }
    }
}

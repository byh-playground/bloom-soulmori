import { DungeonRoute, MAX_DUNGEON_MOBS, ROOM_EDGE, SIDES } from './route.js';
import { ROSTER, MOB_GROUND } from './mob-rules.js';
import { DungeonMobCombat, MobContact } from './mob-combat.js';
import { MobSpacing } from './mob-spacing.js';
import { TrapFloor, FLOOR_TRAP } from './trap-floor.js';
import { TRAP_WARDEN } from './trap-warden.js';
import { DungeonMob } from './mob.js';
import { DungeonBolt } from './bolt.js';
import { DungeonSnapshotSchema } from '../encounter-save.js';

// Per-raid room, roster and its rollback cursor share one owner.
export class DungeonEncounter {
    #THREE;
    #route;
    #presentation;
    #combat;
    #spacing = new MobSpacing();
    #enemies = [];
    #bolts = [];
    #solid = [];
    #fixed = [];
    #clock = 0;
    #lineup = [];
    #trap = null;

    constructor(THREE, seed, presentation) {
        this.#THREE = THREE;
        this.#route = new DungeonRoute(seed);
        this.#presentation = presentation;
        this.#combat = new DungeonMobCombat(THREE, {
            startBolt: (m) => this.#startBolt(m),
        });
        this.#spawn();
    }

    #aliveCount() {
        return this.#enemies.reduce((n, m) => n + (m.hp > 0), 0);
    }

    #reserveCount() {
        return this.#lineup.length - this.#enemies.length;
    }

    #resetDoors() {
        this.#presentation?.updateDoors(this.#route.entry, this.remaining);
    }

    #cleanupBolts() {
        for (const b of this.#bolts) this.#presentation?.removeBolt(b.mesh);
        this.#bolts.length = 0;
    }
    #registerMob(m) {
        this.#presentation?.registerMob(m);
    }
    #removeMob(m) {
        this.#presentation?.removeMob(m);
    }
    #addMob(id, visible = true) {
        const kind = this.#lineup[id];
        const root = new this.#THREE.Group();
        root.visible = visible;
        const spec = this.#trap ? TRAP_WARDEN : ROSTER[kind];
        const warn = this.#presentation?.createWarning(kind, spec) ?? new this.#THREE.Group();
        warn.rotation.x = -Math.PI / 2;
        warn.visible = false;
        const m = new DungeonMob(this.#THREE, { id, kind, spec, root, warn });
        this.#presentation?.createMob(m, this.#trap ? TRAP_WARDEN.scale : 1);
        m.place(this.#route);
        this.#poseMob(m);
        if (visible) this.#registerMob(m);
        this.#enemies.push(m);
    }
    #spawn(initialVisible = true) {
        this.#cleanupBolts();
        this.#clock = 0;
        this.#presentation?.setRoomVisible(!this.#route.boss);
        for (const m of this.#enemies) this.#removeMob(m);
        this.#enemies.length = 0;
        const { seed } = this.#route.snapshot();
        this.#trap = this.#route.trap ? new TrapFloor(seed, this.#route.key) : null;
        this.#presentation?.drawTrap(null);
        this.#lineup = this.#route.encounter();
        for (let i = 0; i < Math.min(MAX_DUNGEON_MOBS, this.#lineup.length); i++)
            this.#addMob(i, initialVisible);
        this.#resetDoors();
    }
    #fillVacancies() {
        if (!this.#reserveCount()) return;
        for (
            let alive = this.#aliveCount();
            alive < MAX_DUNGEON_MOBS && this.#reserveCount();
            alive++
        )
            this.#addMob(this.#enemies.length);
    }
    nearest(pos, range = Infinity, excluded = null) {
        let nearest = null;
        for (const m of this.#enemies) {
            if (m.hp <= 0 || m.phase === 'enter' || m === excluded) continue;
            const gap = MobContact.mobDistance(pos, m.root.position);
            if (gap <= range) {
                range = gap;
                nearest = m;
            }
        }
        return nearest;
    }
    damage(m, amount) {
        if (!m || m.hp <= 0 || m.phase === 'enter' || amount <= 0) return 0;
        const dealt = m.damage(amount);
        if (!m.hp) {
            this.#presentation?.hideMob(m);
            if (!this.remaining) {
                this.#cleanupBolts();
                this.#resetDoors();
            }
        }
        return dealt;
    }
    #addBolt(position, x, z, age, damage) {
        const mesh = this.#presentation?.createBolt(position) ?? new this.#THREE.Group();
        this.#bolts.push(new DungeonBolt(mesh, position, x, z, age, damage));
    }
    #startBolt(m) {
        const { x, y, z } = m.root.position;
        this.#addBolt([x, y + 0.96, z], m.dir.x, m.dir.z, 0, m.spec.damage);
    }
    #strikeTrap(living, hit, onTrapMob) {
        const { playerDamage, mobDamage, push, lift } = FLOOR_TRAP;
        for (const unit of living) {
            const contact = this.#trap.contact(unit.root.position);
            if (contact) hit(unit, playerDamage, contact, push, lift);
        }
        const mob = this.#enemies[0];
        if (!mob.hp) return;
        const contact = this.#trap.contact(mob.root.position, MOB_GROUND);
        if (!contact) return;
        onTrapMob(mob, mobDamage);
        if (mob.hp) mob.launchTrapWarden(contact);
    }

    #poseMob(m) {
        this.#presentation?.poseMob(m, this.#clock, this.#trap ? TRAP_WARDEN.scale : 1);
    }

    advance(dt, units, hit, onSeed, onTrapMob = (mob, amount) => this.damage(mob, amount)) {
        this.#clock += dt;
        const living = units.filter((u) => u.hp > 0 && !u.offline && !u.emergenceKind);
        this.#solid.length = this.#fixed.length = 0;
        for (const m of this.#enemies) {
            if (m.hp <= 0) continue;
            if (m.phase === 'enter') {
                m.advanceEntry(dt, this.#route);
                this.#presentation?.poseMob(m, this.#clock, 1);
                continue;
            }
            if (m.seed) {
                m.advanceSeed(dt, onSeed);
                if (!m.hp) continue;
            }
            const flying = Boolean(m.flight);
            if (flying) m.stepTrapWarden(dt);
            const locked = flying || this.#combat.advance(m, dt, living, hit);
            this.#solid.push(m);
            this.#fixed.push(locked);
            this.#poseMob(m);
        }
        this.#spacing.separateDungeonMobs(this.#solid, this.#fixed);
        this.#advanceBolts(dt, living, hit);
        this.#fillVacancies();
        if (this.#trap?.advance()) this.#strikeTrap(living, hit, onTrapMob);
    }

    #advanceBolts(dt, living, hit) {
        for (let i = this.#bolts.length - 1; i >= 0; i--) {
            const bolt = this.#bolts[i];
            if (this.#combat.advanceBolt(bolt, dt, living, hit)) {
                this.#presentation?.removeBolt(bolt.mesh);
                this.#bolts.splice(i, 1);
            }
        }
    }

    visitFrame(onMob, onBolt) {
        for (const mob of this.#enemies) if (mob.root.visible) onMob(mob, this.#clock);
        for (const [index, bolt] of this.#bolts.entries()) onBolt(bolt, index);
    }

    trapFrame() {
        return this.#trap?.frame() ?? null;
    }

    paintFloor() {
        this.#presentation?.drawTrap(this.trapFrame());
    }

    takeSeed(mob) {
        return mob.takeSeed();
    }
    markSeed(mob, attackerId, amount, seconds) {
        mob.markSeed(attackerId, amount, seconds);
    }
    // Only deterministic, bounded state is retained in each confirmed graph.
    snapshot() {
        return {
            route: this.#route.snapshot(),
            clock: this.#clock,
            mobs: this.#enemies.map((m) => m.snapshot()),
            ...(this.#trap && {
                trap: this.#trap.snapshot(),
                flight: this.#enemies[0].flight ? { ...this.#enemies[0].flight } : null,
            }),
            bolts: this.#bolts.map((b) => b.snapshot()),
        };
    }
    restore(data) {
        DungeonSnapshotSchema.validateDungeonSnapshot(data);
        if (this.#route.restore(data.route)) this.#spawn(false);
        DungeonSnapshotSchema.validateDungeonLayout(data, this.#lineup.length, this.#route.boss);
        this.#fitMobRoster(data.mobs);
        this.#clock = data.clock;
        for (const [i, saved] of data.mobs.entries()) this.#restoreMob(this.#enemies[i], saved, i);
        this.#restoreTrap(data);
        this.#restoreBolts(data.bolts);
        this.#resetDoors();
    }

    #restoreTrap(data) {
        if (!this.#trap && !data.trap && !data.flight) return;
        if (!this.#trap || !data.trap || data.bolts.length) throw Error('잘못된 함정방 상태');
        this.#trap.restore(data.trap);
        const mob = this.#enemies[0];
        mob.restoreFlight(data.flight);
        this.#poseMob(mob);
    }

    #fitMobRoster(saved) {
        for (const m of this.#enemies.splice(saved.length)) this.#removeMob(m);
        // Remove dead actors before any revival so the atlas stays within budget.
        for (const m of this.#enemies) {
            if (m.root.visible && saved[m.id]?.hp === 0) {
                m.hide();
                this.#presentation?.hideMob(m);
            }
        }
        while (this.#enemies.length < saved.length) this.#addMob(this.#enemies.length, false);
    }

    #restoreMob(m, saved, id) {
        m.restore(saved, id, (mob) => {
            if (mob.root.visible) this.#registerMob(mob);
            else this.#presentation?.hideMob(mob);
        });
        this.#poseMob(m);
    }
    #restoreBolts(saved) {
        for (const [i, b] of saved.entries()) {
            const old = this.#bolts[i];
            if (old) old.restore(b);
            else {
                DungeonSnapshotSchema.validateDungeonBolt(b);
                this.#addBolt(b.position, b.x, b.z, b.age, b.damage);
            }
        }
        for (const b of this.#bolts.splice(saved.length)) this.#presentation?.removeBolt(b.mesh);
    }
    restart(sharedSeed) {
        this.#route.restore({ seed: sharedSeed, path: [] });
        this.#spawn();
    }
    get roomKey() {
        return this.#route.key;
    }
    get active() {
        return !this.#route.boss;
    }
    get trap() {
        return Boolean(this.#trap);
    }
    get depth() {
        return this.#route.depth;
    }
    get remaining() {
        return this.#aliveCount() + this.#reserveCount();
    }
    get activeMobs() {
        return this.#aliveCount();
    }
    get reserves() {
        return this.#reserveCount();
    }
    get entry() {
        return this.#route.entry;
    }
    get frameRoster() {
        return [...this.#lineup];
    }
    get roster() {
        return this.#enemies.map((m) => m.kind);
    }

    constrain(p) {
        p.x = MobContact.clamp(p.x, -ROOM_EDGE + 0.35, ROOM_EDGE - 0.35);
        p.z = MobContact.clamp(p.z, -ROOM_EDGE + 0.35, ROOM_EDGE - 0.35);
        return p;
    }

    tryCross(bodies) {
        if (this.#route.boss || this.remaining) return null;
        const side = this.#route.chooseDoor(bodies);
        if (side < 0 || !this.#route.enter(side)) return null;
        this.#spawn();
        return { boss: this.#route.boss, entry: SIDES[this.#route.entry] };
    }
}

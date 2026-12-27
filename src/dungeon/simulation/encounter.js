import { deterministicMath as fixedMath } from '../../vendor/gamekit/deterministic.js';
import { DungeonRoute, MAX_DUNGEON_MOBS, ROOM_EDGE, SIDES } from './route.js';
import { ROSTER, WALL_MARGIN, ENTRY_SECONDS, MOB_GROUND } from './mob-rules.js';
import { DungeonMobCombat, MobContact } from './mob-combat.js';
import { separateDungeonMobs } from './mob-spacing.js';
import { TrapFloor, FLOOR_TRAP } from './trap-floor.js';
import {
    TRAP_WARDEN,
    launchTrapWarden,
    stepTrapWarden,
    validateWardenFlight,
} from './trap-warden.js';
import {
    validateDungeonSnapshot,
    validateDungeonLayout,
    validateDungeonMob,
    validateDungeonBolt,
} from '../encounter-save.js';

const MIX = [
    [-4, 4],
    [4, 5],
    [0, -7],
    [-8, -3],
    [8, -3],
];
const clamp = (n, min, max) => Math.min(max, Math.max(min, n));

// Per-raid room, roster and its rollback cursor share one owner.
export class DungeonEncounter {
    #THREE;
    #route;
    #presentation;
    #combat;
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
            warnAt: (m) => this.#warnAt(m),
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
    #poseEntry(m) {
        const t = clamp(m.age / ENTRY_SECONDS, 0, 1);
        // Rotate among the non-entry edges; land in different lanes. The plan
        // depends only on the shared room and the never-reused encounter ID.
        const n = m.id - MAX_DUNGEON_MOBS;
        const side = (this.#route.entry + 1 + ((this.#route.key + n) % 3)) % SIDES.length;
        const [x, z] = SIDES[side];
        const across = (n % 2 ? -1 : 1) * (4 + Math.floor(n / 3) * 2);
        const edge = ROOM_EDGE - 0.4 - 5.6 * t;
        m.root.position.set(
            x * edge - z * across,
            MOB_GROUND + (t === 1 ? 0 : 2.3 * fixedMath.sin(Math.PI * t)),
            z * edge + x * across,
        );
        m.dir.set(-x, 0, -z);
        m.root.rotation.y = fixedMath.atan2(m.dir.x, m.dir.z);
    }
    #addMob(id, visible = true) {
        const kind = this.#lineup[id];
        const root = new this.#THREE.Group();
        root.visible = visible;
        const spec = this.#trap ? TRAP_WARDEN : ROSTER[kind];
        const warn = this.#presentation?.createWarning(kind, spec) ?? new this.#THREE.Group();
        warn.rotation.x = -Math.PI / 2;
        warn.visible = false;
        const m = {
            id,
            kind,
            spec,
            root,
            warn,
            hp: spec.hp,
            phase: id < MAX_DUNGEON_MOBS ? 'idle' : 'enter',
            age: 0,
            cooldown: id < MAX_DUNGEON_MOBS ? 0.35 + id * 0.17 : 0.25,
            dir: new this.#THREE.Vector3(0, 0, 1),
            velocity: new this.#THREE.Vector3(),
            walking: false,
            struck: new Set(),
            seed: null,
        };
        this.#presentation?.createMob(m, this.#trap ? TRAP_WARDEN.scale : 1);
        if (m.phase === 'enter') this.#poseEntry(m);
        else {
            const [across, forward] = MIX[id];
            const [sx, sz] = SIDES[this.#route.entry];
            root.position.set(-sz * across - sx * forward, MOB_GROUND, sx * across - sz * forward);
        }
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
        const before = m.hp;
        m.hp = Math.max(0, before - Math.round(amount));
        if (!m.hp) {
            m.root.visible = m.warn.visible = false;
            this.#presentation?.hideMob(m);
            if (!this.remaining) {
                this.#cleanupBolts();
                this.#resetDoors();
            }
        }
        return before - m.hp;
    }
    #warnAt(m) {
        const spec = m.spec;
        m.warn.position.copy(m.root.position);
        m.warn.position.y = 0.3;
        m.warn.rotation.z = fixedMath.atan2(m.dir.x, m.dir.z);
        if (spec.rushSpeed || spec.boltSpeed) {
            const length = spec.rushSpeed
                ? Math.min(
                      spec.rushSpeed * spec.rushTime,
                      MobContact.edgeDistance(m.root.position, m.dir, ROOM_EDGE - WALL_MARGIN),
                  )
                : MobContact.edgeDistance(m.root.position, m.dir, ROOM_EDGE);
            m.warn.position.addScaledVector(m.dir, length / 2);
            m.warn.scale.set(spec.radius * 2, length, 1);
        } else m.warn.scale.set(spec.radius, spec.radius, 1);
    }
    #addBolt(position, x, z, age, damage) {
        const mesh = this.#presentation?.createBolt(position) ?? new this.#THREE.Group();
        mesh.position.fromArray(position);
        this.#bolts.push({ mesh, x, z, age, damage });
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
        if (mob.hp) launchTrapWarden(mob, contact);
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
                this.#advanceEntry(m, dt);
                continue;
            }
            if (m.seed) {
                this.#advanceSeed(m, dt, onSeed);
                if (!m.hp) continue;
            }
            const flying = Boolean(m.flight);
            if (flying) stepTrapWarden(m, dt);
            const locked = flying || this.#combat.advance(m, dt, living, hit);
            this.#solid.push(m);
            this.#fixed.push(locked);
            this.#poseMob(m);
        }
        separateDungeonMobs(this.#solid, this.#fixed);
        this.#combat.advanceBolts(this.#bolts, dt, living, hit, this.#presentation?.removeBolt);
        this.#fillVacancies();
        if (this.#trap?.advance()) this.#strikeTrap(living, hit, onTrapMob);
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

    #advanceEntry(m, dt) {
        m.age += dt;
        if (MobContact.reached(m.age, ENTRY_SECONDS)) {
            m.age = ENTRY_SECONDS;
            this.#poseEntry(m);
            m.phase = 'idle';
            m.age = 0;
        } else this.#poseEntry(m);
        this.#presentation?.poseMob(m, this.#clock, 1);
    }

    takeSeed(mob) {
        const seed = mob.seed;
        mob.seed = null;
        return seed;
    }

    markSeed(mob, attackerId, amount, seconds) {
        mob.seed = { attackerId, amount, time: seconds };
    }

    #advanceSeed(m, dt, onSeed) {
        m.seed.time -= dt;
        if (!(m.seed.time <= 0)) return;
        const seed = this.takeSeed(m);
        onSeed(m, seed);
    }

    // Only deterministic, bounded state is retained in each confirmed graph.
    snapshot() {
        return {
            route: this.#route.snapshot(),
            clock: this.#clock,
            mobs: this.#enemies.map((m) => ({
                hp: m.hp,
                position: m.root.position.toArray(),
                dir: m.dir.toArray(),
                phase: m.phase,
                age: m.age,
                cooldown: m.cooldown,
                walking: m.walking,
                struck: [...m.struck],
                seed: m.seed && { ...m.seed },
            })),
            ...(this.#trap && {
                trap: this.#trap.snapshot(),
                flight: this.#enemies[0].flight ? { ...this.#enemies[0].flight } : null,
            }),
            bolts: this.#bolts.map((b) => ({
                position: b.mesh.position.toArray(),
                x: b.x,
                z: b.z,
                age: b.age,
                damage: b.damage,
            })),
        };
    }
    restore(data) {
        validateDungeonSnapshot(data);
        if (this.#route.restore(data.route)) this.#spawn(false);
        validateDungeonLayout(data, this.#lineup.length, this.#route.boss);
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
        if (data.flight) validateWardenFlight(data.flight);
        mob.flight = data.flight && { ...data.flight };
        this.#poseMob(mob);
    }

    #fitMobRoster(saved) {
        for (const m of this.#enemies.splice(saved.length)) this.#removeMob(m);
        // Remove dead actors before any revival so the atlas stays within budget.
        for (const m of this.#enemies) {
            if (m.root.visible && saved[m.id]?.hp === 0) {
                m.root.visible = false;
                this.#presentation?.hideMob(m);
            }
        }
        while (this.#enemies.length < saved.length) this.#addMob(this.#enemies.length, false);
    }

    #restoreMob(m, saved, id) {
        validateDungeonMob(saved, m.spec.hp, id);
        m.hp = saved.hp;
        m.root.position.fromArray(saved.position);
        m.dir.fromArray(saved.dir);
        m.root.rotation.y = fixedMath.atan2(m.dir.x, m.dir.z);
        m.phase = saved.phase;
        m.age = saved.age;
        m.cooldown = saved.cooldown;
        m.walking = saved.walking;
        m.seed = saved.seed && { ...saved.seed };
        m.struck.clear();
        for (const id of saved.struck) m.struck.add(id);
        const alive = m.hp > 0;
        if (m.root.visible !== alive) {
            m.root.visible = alive;
            if (m.root.visible) this.#registerMob(m);
            else this.#presentation?.hideMob(m);
        }
        m.warn.visible =
            m.root.visible &&
            (m.phase === 'windup' ||
                (m.kind === 'lantern' && m.phase === 'recover' && m.age < 0.16));
        if (m.warn.visible) this.#warnAt(m);
        this.#poseMob(m);
    }

    #restoreBolts(saved) {
        for (const [i, b] of saved.entries()) {
            validateDungeonBolt(b);
            const old = this.#bolts[i];
            if (old) {
                old.mesh.position.fromArray(b.position);
                Object.assign(old, { x: b.x, z: b.z, age: b.age, damage: b.damage });
            } else this.#addBolt(b.position, b.x, b.z, b.age, b.damage);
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
        p.x = clamp(p.x, -ROOM_EDGE + 0.35, ROOM_EDGE - 0.35);
        p.z = clamp(p.z, -ROOM_EDGE + 0.35, ROOM_EDGE - 0.35);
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

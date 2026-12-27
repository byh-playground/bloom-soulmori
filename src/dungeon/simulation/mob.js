import { deterministicMath as fixedMath } from '../../vendor/gamekit/deterministic.js';
import { MAX_DUNGEON_MOBS, ROOM_EDGE, SIDES } from './route.js';
import { WALL_MARGIN, ENTRY_SECONDS, MOB_GROUND, MOB_EDGE, BETWEEN_CASTS } from './mob-rules.js';
import { MobContact } from './mob-combat.js';
import { time } from '../../raid/simulation/rules.js';
import { FLOOR_TRAP } from './trap-floor.js';
import { WARDEN_GRAVITY, WardenFlightRules } from './trap-warden.js';
import { DungeonSnapshotSchema } from '../encounter-save.js';
const MIX = [
    [-4, 4],
    [4, 5],
    [0, -7],
    [-8, -3],
    [8, -3],
];
export class DungeonMob {
    #hp;
    #phase;
    #age = 0;
    #cooldown;
    #walking = false;
    #struck = new Set();
    #seed = null;
    #flight;
    #dir;
    #velocity;
    constructor(THREE, { id, kind, spec, root, warn }) {
        Object.assign(this, { id, kind, spec, root, warn });
        this.#hp = spec.hp;
        this.#phase = id < MAX_DUNGEON_MOBS ? 'idle' : 'enter';
        this.#cooldown = id < MAX_DUNGEON_MOBS ? 0.35 + id * 0.17 : 0.25;
        this.#dir = new THREE.Vector3(0, 0, 1);
        this.#velocity = new THREE.Vector3();
    }
    get hp() {
        return this.#hp;
    }
    get phase() {
        return this.#phase;
    }
    get age() {
        return this.#age;
    }
    get cooldown() {
        return this.#cooldown;
    }
    get walking() {
        return this.#walking;
    }
    get seed() {
        return this.#seed;
    }
    get flight() {
        return this.#flight;
    }
    get dir() {
        return this.#dir;
    }
    get velocity() {
        return this.#velocity;
    }
    hasStruck(id) {
        return this.#struck.has(id);
    }
    place(route) {
        if (this.#phase === 'enter') this.#poseEntry(route);
        else {
            const [across, forward] = MIX[this.id],
                [sx, sz] = SIDES[route.entry];
            this.root.position.set(
                -sz * across - sx * forward,
                MOB_GROUND,
                sx * across - sz * forward,
            );
        }
    }
    damage(amount) {
        if (this.#hp <= 0 || this.#phase === 'enter' || amount <= 0) return 0;
        const before = this.#hp;
        this.#hp = Math.max(0, before - Math.round(amount));
        if (!this.#hp) this.root.visible = this.warn.visible = false;
        return before - this.#hp;
    }
    hide() {
        this.root.visible = false;
    }
    restoreFlight(flight) {
        if (flight) WardenFlightRules.validateWardenFlight(flight);
        this.#flight = flight && { ...flight };
    }
    beginCombatTick(dt) {
        const locked = this.#phase === 'windup' || this.#phase === 'rush';
        this.#age += dt;
        this.#cooldown -= dt;
        this.#walking = false;
        this.#velocity.set(0, 0, 0);
        return locked;
    }
    markStruck(id) {
        this.#struck.add(id);
    }
    finishWindup() {
        this.warn.visible = true;
        if (!MobContact.reached(this.#age, this.spec.tell)) return false;
        this.warn.visible = false;
        this.#phase = this.kind === 'beetle' ? 'rush' : 'recover';
        this.#age = 0;
        return true;
    }
    showWarning() {
        this.warn.visible = true;
        this.warnAt();
    }
    advanceRush(dt, previous) {
        const p = this.root.position;
        const step = this.spec.rushSpeed * dt;
        const travel = Math.min(step, MobContact.edgeDistance(p, this.#dir, MOB_EDGE));
        previous.copy(p);
        p.addScaledVector(this.#dir, travel);
        this.#walking = travel > 0;
        return travel < step;
    }
    finishRushIfNeeded(reachedWall) {
        if (!reachedWall && !MobContact.reached(this.#age, this.spec.rushTime)) return;
        this.#phase = 'recover';
        this.#age = 0;
    }
    advanceRecover() {
        if (this.#age >= 0.16) this.warn.visible = false;
        if (MobContact.reached(this.#age, this.spec.recover)) {
            this.#phase = 'idle';
            this.#age = 0;
            this.#cooldown = BETWEEN_CASTS + (this.id * time.stepMs) / 1000;
        }
    }
    aimAt(aim) {
        if (aim.lengthSq() > 0.01) this.#dir.copy(aim).normalize();
        this.root.rotation.y = fixedMath.atan2(this.#dir.x, this.#dir.z);
    }
    beginWindup() {
        this.#phase = 'windup';
        this.#age = 0;
        this.#struck.clear();
        this.warnAt();
        this.warn.visible = true;
    }
    moveTowards(dt) {
        this.#velocity.copy(this.#dir).multiplyScalar(this.spec.speed);
        this.root.position.addScaledVector(this.#velocity, dt);
        this.#walking = true;
    }
    setPlanar(x, z) {
        this.root.position.x = x;
        this.root.position.z = z;
    }
    confine() {
        const p = this.root.position;
        this.setPlanar(
            MobContact.clamp(p.x, -MOB_EDGE, MOB_EDGE),
            MobContact.clamp(p.z, -MOB_EDGE, MOB_EDGE),
        );
    }
    #poseEntry(route) {
        const t = MobContact.clamp(this.#age / ENTRY_SECONDS, 0, 1);
        // Rotate among the non-entry edges; land in different lanes. The plan
        // depends only on the shared room and the never-reused encounter ID.
        const n = this.id - MAX_DUNGEON_MOBS;
        const side = (route.entry + 1 + ((route.key + n) % 3)) % SIDES.length;
        const [x, z] = SIDES[side];
        const across = (n % 2 ? -1 : 1) * (4 + Math.floor(n / 3) * 2);
        const edge = ROOM_EDGE - 0.4 - 5.6 * t;
        this.root.position.set(
            x * edge - z * across,
            MOB_GROUND + (t === 1 ? 0 : 2.3 * fixedMath.sin(Math.PI * t)),
            z * edge + x * across,
        );
        this.#dir.set(-x, 0, -z);
        this.root.rotation.y = fixedMath.atan2(this.#dir.x, this.#dir.z);
    }
    warnAt() {
        const spec = this.spec;
        this.warn.position.copy(this.root.position);
        this.warn.position.y = 0.3;
        this.warn.rotation.z = fixedMath.atan2(this.#dir.x, this.#dir.z);
        if (spec.rushSpeed || spec.boltSpeed) {
            const length = spec.rushSpeed
                ? Math.min(
                      spec.rushSpeed * spec.rushTime,
                      MobContact.edgeDistance(
                          this.root.position,
                          this.#dir,
                          ROOM_EDGE - WALL_MARGIN,
                      ),
                  )
                : MobContact.edgeDistance(this.root.position, this.#dir, ROOM_EDGE);
            this.warn.position.addScaledVector(this.#dir, length / 2);
            this.warn.scale.set(spec.radius * 2, length, 1);
        } else this.warn.scale.set(spec.radius, spec.radius, 1);
    }
    advanceEntry(dt, route) {
        this.#age += dt;
        if (MobContact.reached(this.#age, ENTRY_SECONDS)) {
            this.#age = ENTRY_SECONDS;
            this.#poseEntry(route);
            this.#phase = 'idle';
            this.#age = 0;
        } else this.#poseEntry(route);
    }

    takeSeed() {
        const seed = this.#seed;
        this.#seed = null;
        return seed;
    }

    markSeed(attackerId, amount, seconds) {
        this.#seed = { attackerId, amount, time: seconds };
    }

    advanceSeed(dt, onSeed) {
        this.#seed.time -= dt;
        if (!(this.#seed.time <= 0)) return;
        const seed = this.takeSeed();
        onSeed(this, seed);
    }

    restore(saved, id, visibilityChanged) {
        DungeonSnapshotSchema.validateDungeonMob(saved, this.spec.hp, id);
        this.#hp = saved.hp;
        this.root.position.fromArray(saved.position);
        this.#dir.fromArray(saved.dir);
        this.root.rotation.y = fixedMath.atan2(this.#dir.x, this.#dir.z);
        this.#phase = saved.phase;
        this.#age = saved.age;
        this.#cooldown = saved.cooldown;
        this.#walking = saved.walking;
        this.#seed = saved.seed && { ...saved.seed };
        this.#struck.clear();
        for (const id of saved.struck) this.#struck.add(id);
        const alive = this.#hp > 0;
        if (this.root.visible !== alive) {
            this.root.visible = alive;
            visibilityChanged(this);
        }
        this.warn.visible =
            this.root.visible &&
            (this.#phase === 'windup' ||
                (this.kind === 'lantern' && this.#phase === 'recover' && this.#age < 0.16));
        if (this.warn.visible) this.warnAt();
    }

    snapshot() {
        return {
            hp: this.#hp,
            position: this.root.position.toArray(),
            dir: this.#dir.toArray(),
            phase: this.#phase,
            age: this.#age,
            cooldown: this.#cooldown,
            walking: this.#walking,
            struck: [...this.#struck],
            seed: this.#seed && { ...this.#seed },
        };
    }
    launchTrapWarden(origin) {
        const p = this.root.position;
        let dx = p.x - origin.x;
        const dz = p.z - origin.z;
        if (!dx && !dz) dx = 1;
        const push = FLOOR_TRAP.push / fixedMath.hypot(dx, dz);
        this.#flight = { x: dx * push, z: dz * push, y: FLOOR_TRAP.lift, age: 0 };
        this.warn.visible = false;
        this.#phase = 'recover';
        this.#age = 0;
        this.#walking = false;
        this.#velocity.set(dx * push, 0, dz * push);
    }

    stepTrapWarden(dt) {
        const f = this.#flight;
        const p = this.root.position;
        f.age += dt;
        f.y -= WARDEN_GRAVITY * dt;
        p.y += f.y * dt;
        p.x = WardenFlightRules.drift(p.x, f.x, dt);
        p.z = WardenFlightRules.drift(p.z, f.z, dt);
        this.#velocity.set(f.x, 0, f.z);
        const drag = fixedMath.exp(-1.3 * dt);
        f.x *= drag;
        f.z *= drag;
        if (p.y > MOB_GROUND) return;
        p.y = MOB_GROUND;
        this.#flight = null;
        this.#velocity.set(0, 0, 0);
    }
}

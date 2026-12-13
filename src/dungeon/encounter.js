import {
    chooseDungeonDoor,
    createDungeonRoute,
    MAX_DUNGEON_MOBS,
    ROOM_EDGE,
    SIDES,
} from './route.js';
import { createDungeonMob } from './mob-art.js';
import { createCombatRules, time } from '../raid/rules.js';

// Derive cadence and reach from the existing bosses, not a separate difficulty clock.
const bear = createCombatRules(1);
const charge = createCombatRules(2);
const { SLAM, SWEEP, LEAP, BOLT, SPIN } = bear.bossPatterns;
const midpoint = ({ min, max }) => (min + max) / 2;
const tickSeconds = (ms) => (time.ceilTicks(ms) * time.stepMs) / 1000;
const pattern = ({ windupMs, recoveryMs, damage }, tellMs, radius, damageScale) => ({
    tell: tickSeconds(tellMs ?? midpoint(windupMs)),
    recover: tickSeconds(recoveryMs),
    radius,
    damage: Math.round(damage * damageScale),
});
const ROSTER = Object.freeze({
    boar: {
        ...pattern(SLAM, SLAM.windupMs.min, midpoint(SLAM.radius) * 0.7, 0.35),
        bodyRadius: 0.95,
        hp: 59,
        speed: bear.bossMoveSpeed,
        range: midpoint(SLAM.radius) * 0.6,
    },
    mushroom: {
        ...pattern(BOLT, BOLT.windupMs.min * 0.75, 0.94, 0.3),
        bodyRadius: 0.85,
        hp: 52,
        speed: 0,
        range: bear.bowRange * 1.1,
        boltSpeed: (14 / (midpoint(BOLT.activeMs) / 1000)) * 1.15,
    },
    beetle: {
        ...pattern(charge.bossPatterns.LEAP, LEAP.windupMs.min, 1.55, 0.4),
        bodyRadius: 0.95,
        hp: 72,
        speed: bear.bossMoveSpeed * 0.65,
        range: charge.leapReach * 0.5,
        rushTime: tickSeconds(midpoint(LEAP.activeMs)),
        rushSpeed: (charge.leapReach / (midpoint(LEAP.activeMs) / 1000)) * 0.65,
    },
    root: {
        ...pattern(SWEEP, null, midpoint(SWEEP.radius) * 0.5, 0.4),
        bodyRadius: 0.85,
        hp: 64,
        speed: bear.bossMoveSpeed * 0.8,
        range: midpoint(SWEEP.radius) * 0.4,
    },
    lantern: {
        ...pattern(SPIN, null, midpoint(SPIN.radius) * 0.6, 0.35),
        bodyRadius: 0.65,
        hp: 55,
        speed: bear.bossMoveSpeed * 0.65,
        range: midpoint(SPIN.radius) * 0.45,
    },
});
const BETWEEN_CASTS = tickSeconds(SLAM.recoveryMs);
const reached = (age, duration) => age + 1e-9 >= duration;
const WALL_MARGIN = 1;
const MOB_EDGE = ROOM_EDGE - WALL_MARGIN;
const SEPARATION_PASSES = 4;
const ENTRY_SECONDS = tickSeconds(500);
const MOB_GROUND = 0.27;
const MIX = [
    [-4, 4],
    [4, 5],
    [0, -7],
    [-8, -3],
    [8, -3],
];
const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const clamp = (n, min, max) => Math.min(max, Math.max(min, n));

export function createDungeonEncounter(THREE, scene, makeBox, seed, actors) {
    const route = createDungeonRoute(seed);
    const world = new THREE.Group();
    world.name = 'Dungeon Expedition';
    scene.add(world);
    const doors = [];
    const enemies = [];
    const bolts = [];
    const palette = [0x5f7668, 0x6d7a67, 0x54695e, 0x637365];
    const floor = makeBox(ROOM_EDGE * 2, 0.26, ROOM_EDGE * 2, 0x52685d, { castShadow: false });
    floor.position.y = 0.08;
    world.add(floor);
    const slabGeom = new THREE.BoxGeometry(3.54, 0.09, 3.54);
    const tiles = new THREE.InstancedMesh(
        slabGeom,
        new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.94 }),
        100,
    );
    const transform = new THREE.Matrix4(),
        color = new THREE.Color();
    let count = 0;
    for (let z = 0; z < 10; z++)
        for (let x = 0; x < 10; x++) {
            transform.makeTranslation(-16.2 + x * 3.6, 0.233, -16.2 + z * 3.6);
            tiles.setMatrixAt(count, transform);
            tiles.setColorAt(count++, color.setHex(palette[(x * 31 + z * 37 + x * z) % 4]));
        }
    tiles.receiveShadow = true;
    world.add(tiles);

    function box(parent, x, y, z, a, b, c, shade, options) {
        const mesh = makeBox(a, b, c, shade, options);
        mesh.position.set(x, y, z);
        parent.add(mesh);
        return mesh;
    }
    for (const [x, z] of SIDES) {
        const side = new THREE.Group();
        side.position.set(x * ROOM_EDGE, 0, z * ROOM_EDGE);
        side.rotation.y = Math.atan2(x, z);
        world.add(side);
        for (const sign of [-1, 1]) {
            box(side, sign * 10.32, 0.64, 0, 15.3, 1.2, 0.83, 0x586c64);
            box(side, sign * 10.32, 1.29, 0, 15.3, 0.22, 1.0, 0x8b9781);
            for (let i = 0; i < 4; i++)
                box(side, sign * (5.4 + i * 3.4), 1.37, 0, 0.93, 0.39, 1.06, 0x718572);
        }
        for (const sign of [-1, 1]) {
            box(side, sign * 2.56, 1.95, 0, 1.05, 3.8, 1.06, 0x6b8072);
            box(side, sign * 2.5, 3.6, 0, 1.23, 0.38, 1.15, 0x91a18a);
        }
        box(side, 0, 3.8, 0, 5.45, 0.68, 1, 0x758a7a);
        const slab = box(side, 0, 1.76, 0, 4.05, 3.1, 0.43, 0x40544c);
        const threshold = box(side, 0, 0.28, -0.23, 4.1, 0.27, 1.53, 0x647969, {
            castShadow: false,
        });
        const rune = box(side, 0, 3.86, 0.62, 0.59, 0.48, 0.16, 0x9ca588, {
            emissive: 0x9ca588,
            emissiveIntensity: 0.25,
            castShadow: false,
        });
        const marker = box(side, 0, 0.298, -1.17, 1.2, 0.026, 0.72, 0xb1dbc0, {
            emissive: 0x87b898,
            emissiveIntensity: 0.7,
            castShadow: false,
        });
        doors.push({ slab, threshold, rune, marker });
    }

    const tellMaterial = new THREE.MeshBasicMaterial({
        color: 0xffba70,
        transparent: true,
        opacity: 0.53,
        depthWrite: false,
        side: THREE.DoubleSide,
    });
    const ringGeometry = new THREE.RingGeometry(0.87, 1, 32);
    const halfRingGeometry = new THREE.RingGeometry(0.87, 1, 16, 1, Math.PI, Math.PI);
    const stripGeometry = new THREE.PlaneGeometry(1, 1);
    const sporeGeometry = new THREE.BoxGeometry(0.43, 0.43, 0.43);
    const sporeMaterial = new THREE.MeshBasicMaterial({ color: 0xffcb98 });
    const cursor = new THREE.Vector3();
    const previousPosition = new THREE.Vector3();
    const contactPosition = new THREE.Vector3();
    let clock = 0;
    let lineup = [];
    const aliveCount = () => enemies.reduce((n, m) => n + (m.hp > 0), 0);
    const reserves = () => lineup.length - enemies.length;
    const remaining = () => aliveCount() + reserves();
    function resetDoors() {
        for (const [side, d] of doors.entries()) {
            const open = side !== route.entry && remaining() === 0;
            d.slab.visible = !open;
            d.marker.visible = open;
            d.threshold.material.color.setHex(open ? 0x92c5a4 : 0x647969);
            d.rune.material.emissiveIntensity = open ? 1.4 : 0.25;
        }
    }
    function cleanupBolts() {
        for (const b of bolts) actors.removeEffect(b.mesh);
        bolts.length = 0;
    }
    function registerMob(m) {
        const actor = actors.create(m);
        for (const part of m.art.movingParts) actor.add(part);
    }
    function removeMob(m) {
        actors.destroy(m);
        m.warn.removeFromParent();
        for (const part of m.art.rig.children) part.material.dispose();
    }
    function poseEntry(m) {
        const t = clamp(m.age / ENTRY_SECONDS, 0, 1);
        // Rotate among the non-entry edges; land in different lanes. The plan
        // depends only on the shared room and the never-reused encounter ID.
        const n = m.id - MAX_DUNGEON_MOBS;
        const side = (route.entry + 1 + ((route.key + n) % 3)) % SIDES.length;
        const [x, z] = SIDES[side];
        const across = (n % 2 ? -1 : 1) * (4 + Math.floor(n / 3) * 2);
        const edge = ROOM_EDGE - 0.4 - 5.6 * t;
        m.root.position.set(
            x * edge - z * across,
            MOB_GROUND + (t === 1 ? 0 : 2.3 * Math.sin(Math.PI * t)),
            z * edge + x * across,
        );
        m.dir.set(-x, 0, -z);
        m.root.rotation.y = Math.atan2(m.dir.x, m.dir.z);
    }
    function addMob(id, visible = true) {
        const kind = lineup[id];
        const root = new THREE.Group();
        const art = createDungeonMob(THREE, kind, actors.makePart);
        root.add(art.rig);
        root.visible = visible;
        const spec = ROSTER[kind];
        const area =
            spec.rushSpeed || spec.boltSpeed
                ? stripGeometry
                : kind === 'lantern'
                  ? ringGeometry
                  : halfRingGeometry;
        const warn = new THREE.Mesh(area, tellMaterial);
        warn.rotation.x = -Math.PI / 2;
        warn.visible = false;
        world.add(warn);
        const m = {
            id,
            kind,
            spec,
            root,
            art,
            rig: art.rig,
            warn,
            hp: spec.hp,
            phase: id < MAX_DUNGEON_MOBS ? 'idle' : 'enter',
            age: 0,
            cooldown: id < MAX_DUNGEON_MOBS ? 0.35 + id * 0.17 : 0.25,
            dir: new THREE.Vector3(0, 0, 1),
            velocity: new THREE.Vector3(),
            walking: false,
            struck: new Set(),
            seed: null,
        };
        if (m.phase === 'enter') poseEntry(m);
        else {
            const [across, forward] = MIX[id];
            const [sx, sz] = SIDES[route.entry];
            root.position.set(-sz * across - sx * forward, MOB_GROUND, sx * across - sz * forward);
        }
        m.art.animate({ ...m, clock });
        if (visible) registerMob(m);
        enemies.push(m);
    }
    function spawn(initialVisible = true) {
        cleanupBolts();
        clock = 0;
        world.visible = !route.boss;
        for (const m of enemies) removeMob(m);
        enemies.length = 0;
        lineup = route.encounter();
        for (let i = 0; i < Math.min(MAX_DUNGEON_MOBS, lineup.length); i++)
            addMob(i, initialVisible);
        resetDoors();
    }
    function fillVacancies() {
        if (!reserves()) return;
        for (let alive = aliveCount(); alive < MAX_DUNGEON_MOBS && reserves(); alive++)
            addMob(enemies.length);
    }
    spawn();

    function nearest(pos, range = Infinity, excluded = null) {
        let nearest = null;
        for (const m of enemies) {
            if (m.hp <= 0 || m.phase === 'enter' || m === excluded) continue;
            const gap = dist(pos, m.root.position);
            if (gap <= range) {
                range = gap;
                nearest = m;
            }
        }
        return nearest;
    }
    function damage(m, amount) {
        if (!m || m.hp <= 0 || m.phase === 'enter' || amount <= 0) return 0;
        const before = m.hp;
        m.hp = Math.max(0, before - Math.round(amount));
        if (!m.hp) {
            m.root.visible = m.warn.visible = false;
            actors.destroy(m);
            if (!remaining()) {
                cleanupBolts();
                resetDoors();
            }
        }
        return before - m.hp;
    }
    function nearestTravelPoint(point, start, end) {
        const dx = end.x - start.x;
        const dz = end.z - start.z;
        const span = dx * dx + dz * dz;
        if (!span) return contactPosition.copy(end);
        const t = clamp(((point.x - start.x) * dx + (point.z - start.z) * dz) / span, 0, 1);
        return contactPosition.lerpVectors(start, end, t);
    }
    function hitThreat(m, units, hit, radius, directional = false, start = null) {
        for (const u of units) {
            if (u.hp <= 0 || m.struck.has(u.id)) continue;
            const contact = start
                ? nearestTravelPoint(u.root.position, start, m.root.position)
                : m.root.position;
            const delta = cursor.copy(u.root.position).sub(contact);
            if (Math.hypot(delta.x, delta.z) > radius || u.root.position.y > 1.75) continue;
            if (directional && delta.x * m.dir.x + delta.z * m.dir.z < 0) continue;
            m.struck.add(u.id);
            hit(u, m.spec.damage, contact, 2, 0);
        }
    }
    const aim = new THREE.Vector3();
    function edgeDistance(p, direction, edge) {
        const axis = (position, delta) =>
            delta === 0 ? Infinity : ((delta > 0 ? edge : -edge) - position) / delta;
        return Math.max(0, Math.min(axis(p.x, direction.x), axis(p.z, direction.z)));
    }
    function warnAt(m) {
        const spec = m.spec;
        m.warn.position.copy(m.root.position);
        m.warn.position.y = 0.3;
        m.warn.rotation.z = Math.atan2(m.dir.x, m.dir.z);
        if (spec.rushSpeed || spec.boltSpeed) {
            const length = spec.rushSpeed
                ? Math.min(
                      spec.rushSpeed * spec.rushTime,
                      edgeDistance(m.root.position, m.dir, ROOM_EDGE - WALL_MARGIN),
                  )
                : edgeDistance(m.root.position, m.dir, ROOM_EDGE);
            m.warn.position.addScaledVector(m.dir, length / 2);
            m.warn.scale.set(spec.radius * 2, length, 1);
        } else m.warn.scale.set(spec.radius, spec.radius, 1);
    }
    function addBolt(position, x, z, age, damage) {
        const mesh = new THREE.Mesh(sporeGeometry, sporeMaterial);
        mesh.position.fromArray(position);
        actors.addEffect(world, mesh);
        bolts.push({ mesh, x, z, age, damage });
    }
    function startBolt(m) {
        const { x, y, z } = m.root.position;
        addBolt([x, y + 0.96, z], m.dir.x, m.dir.z, 0, m.spec.damage);
    }
    // Keep the existing sweep/telegraph coordinates fixed, and move the other
    // mob out of the way. Work is bounded to four passes over at most five mobs.
    const solid = [];
    const fixed = [];
    function separateMobs() {
        for (let pass = 0; pass < SEPARATION_PASSES; pass++) {
            let moved = false;
            for (let i = 0; i < solid.length; i++) {
                const a = solid[i];
                if (a.hp <= 0) continue;
                const p = a.root.position;
                for (let j = i + 1; j < solid.length; j++) {
                    const b = solid[j];
                    if (b.hp <= 0 || (fixed[i] && fixed[j])) continue;
                    const q = b.root.position;
                    const target = a.spec.bodyRadius + b.spec.bodyRadius;
                    let dx = q.x - p.x;
                    let dz = q.z - p.z;
                    const length2 = dx * dx + dz * dz;
                    if (length2 >= (target - 1e-5) ** 2) continue;
                    const length = Math.sqrt(length2);
                    if (length > 1e-6) {
                        dx /= length;
                        dz /= length;
                    } else if ((a.id + b.id) % 2) {
                        dx = p.x >= 0 ? -1 : 1;
                        dz = 0;
                    } else {
                        dx = 0;
                        dz = p.z >= 0 ? -1 : 1;
                    }
                    const overlap = target - length;
                    const roomA = fixed[i] ? 0 : spaceAlong(p, -dx, -dz);
                    const roomB = fixed[j] ? 0 : spaceAlong(q, dx, dz);
                    // At a wall, use the free mob's remaining space instead of
                    // repeatedly clamping away its partner's half of the correction.
                    const awayA = Math.min(roomA, Math.max(overlap / 2, overlap - roomB));
                    const awayB = Math.min(roomB, overlap - awayA);
                    if (awayA + awayB <= 1e-6 && (!fixed[i] || !fixed[j])) {
                        // Two nearby bodies can both be pinned orthogonally at a corner.
                        // Give a free body an inward tangent instead of leaving it stuck.
                        const free = fixed[j] ? p : q;
                        const offset = overlap / 2;
                        if (Math.abs(dx) >= Math.abs(dz))
                            free.z = clamp(
                                free.z + (free.z > 0 ? -offset : offset),
                                -MOB_EDGE,
                                MOB_EDGE,
                            );
                        else
                            free.x = clamp(
                                free.x + (free.x > 0 ? -offset : offset),
                                -MOB_EDGE,
                                MOB_EDGE,
                            );
                    } else {
                        p.x -= dx * awayA;
                        p.z -= dz * awayA;
                        q.x += dx * awayB;
                        q.z += dz * awayB;
                    }
                    moved = true;
                }
            }
            if (!moved) break;
        }
    }
    function spaceAlong(p, x, z) {
        const alongX = x === 0 ? Infinity : ((x > 0 ? MOB_EDGE : -MOB_EDGE) - p.x) / x;
        const alongZ = z === 0 ? Infinity : ((z > 0 ? MOB_EDGE : -MOB_EDGE) - p.z) / z;
        return Math.max(0, Math.min(alongX, alongZ));
    }
    function advance(dt, units, hit, onSeed) {
        clock += dt;
        const living = units.filter((u) => u.hp > 0 && !u.offline && !u.emergenceKind);
        solid.length = fixed.length = 0;
        for (const m of enemies) {
            if (m.hp <= 0) continue;
            if (m.phase === 'enter') {
                m.age += dt;
                if (reached(m.age, ENTRY_SECONDS)) {
                    m.age = ENTRY_SECONDS;
                    poseEntry(m);
                    m.phase = 'idle';
                    m.age = 0;
                } else poseEntry(m);
                m.art.animate({ ...m, clock });
                continue;
            }
            if (m.seed) {
                m.seed.time -= dt;
                if (m.seed.time <= 0) {
                    const seed = m.seed;
                    m.seed = null;
                    onSeed(m, seed);
                }
                if (!m.hp) continue;
            }
            const locked = m.phase === 'windup' || m.phase === 'rush';
            m.age += dt;
            m.cooldown -= dt;
            m.walking = false;
            m.velocity.set(0, 0, 0);
            const p = m.root.position;
            if (m.phase === 'windup') {
                m.warn.visible = true;
                if (reached(m.age, m.spec.tell)) {
                    m.warn.visible = false;
                    m.phase = m.kind === 'beetle' ? 'rush' : 'recover';
                    m.age = 0;
                    if (m.kind === 'mushroom') startBolt(m);
                    else if (m.kind !== 'beetle') {
                        if (m.kind === 'lantern') {
                            m.warn.visible = true;
                            warnAt(m);
                        }
                        hitThreat(m, living, hit, m.spec.radius, m.kind !== 'lantern');
                    }
                }
            } else if (m.phase === 'rush') {
                const step = m.spec.rushSpeed * dt;
                const travel = Math.min(step, edgeDistance(p, m.dir, ROOM_EDGE - WALL_MARGIN));
                previousPosition.copy(p);
                p.addScaledVector(m.dir, travel);
                m.walking = travel > 0;
                hitThreat(m, living, hit, m.spec.radius, true, previousPosition);
                if (travel < step || reached(m.age, m.spec.rushTime)) {
                    m.phase = 'recover';
                    m.age = 0;
                }
            } else if (m.phase === 'recover') {
                if (m.age >= 0.16) m.warn.visible = false;
                if (reached(m.age, m.spec.recover)) {
                    m.phase = 'idle';
                    m.age = 0;
                    m.cooldown = BETWEEN_CASTS + (m.id * time.stepMs) / 1000;
                }
            } else if (living.length) {
                let target = living[0],
                    gap = dist(p, target.root.position);
                for (const u of living) {
                    const near = dist(p, u.root.position);
                    if (near < gap) {
                        gap = near;
                        target = u;
                    }
                }
                aim.copy(target.root.position).sub(p).setY(0);
                if (aim.lengthSq() > 0.01) m.dir.copy(aim).normalize();
                m.root.rotation.y = Math.atan2(m.dir.x, m.dir.z);
                if (gap <= m.spec.range && m.cooldown <= 0) {
                    m.phase = 'windup';
                    m.age = 0;
                    m.struck.clear();
                    warnAt(m);
                    m.warn.visible = true;
                } else if (gap > m.spec.range * 0.77 && m.spec.speed) {
                    m.velocity.copy(m.dir).multiplyScalar(m.spec.speed);
                    p.addScaledVector(m.velocity, dt);
                    m.walking = true;
                }
            }
            p.x = clamp(p.x, -MOB_EDGE, MOB_EDGE);
            p.z = clamp(p.z, -MOB_EDGE, MOB_EDGE);
            solid.push(m);
            fixed.push(locked || m.warn.visible);
            m.art.animate({ ...m, clock });
        }
        separateMobs();
        for (let i = bolts.length - 1; i >= 0; i--) {
            const b = bolts[i];
            const p = b.mesh.position;
            b.age += dt;
            previousPosition.copy(p);
            p.x += b.x * ROSTER.mushroom.boltSpeed * dt;
            p.z += b.z * ROSTER.mushroom.boltSpeed * dt;
            const u = living.find(
                (u) =>
                    u.root.position.y < 1.48 &&
                    dist(
                        u.root.position,
                        nearestTravelPoint(u.root.position, previousPosition, p),
                    ) <= ROSTER.mushroom.radius,
            );
            if (u) hit(u, b.damage, contactPosition, 2, 0);
            if (u || b.age > 1.65 || Math.max(Math.abs(p.x), Math.abs(p.z)) > ROOM_EDGE) {
                actors.removeEffect(b.mesh);
                bolts.splice(i, 1);
            }
        }
        fillVacancies();
    }

    // Only deterministic, bounded state is retained in each confirmed graph.
    function snapshot() {
        return {
            route: route.snapshot(),
            clock,
            mobs: enemies.map((m) => ({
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
            bolts: bolts.map((b) => ({
                position: b.mesh.position.toArray(),
                x: b.x,
                z: b.z,
                age: b.age,
                damage: b.damage,
            })),
        };
    }
    const validVec = (v) => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite);
    const validId = (id) => Number.isSafeInteger(id) && id >= 0;
    const phases = ['enter', 'idle', 'windup', 'rush', 'recover'];
    function restore(data) {
        if (
            !Number.isFinite(data?.clock) ||
            data.clock < 0 ||
            !Array.isArray(data.mobs) ||
            !Array.isArray(data.bolts) ||
            data.bolts.length > 16
        )
            throw Error('잘못된 던전 상태');
        if (route.restore(data.route)) spawn(false);
        if (
            data.mobs.length < Math.min(MAX_DUNGEON_MOBS, lineup.length) ||
            data.mobs.length > lineup.length ||
            data.mobs.filter((saved) => saved?.hp > 0).length > MAX_DUNGEON_MOBS ||
            (route.boss && data.bolts.length)
        )
            throw Error('잘못된 방 구성');
        for (const m of enemies.splice(data.mobs.length)) removeMob(m);
        // Remove actors that are dead in this snapshot before reviving anyone or
        // registering reinforcement, so the actor atlas never exceeds its budget.
        for (const m of enemies) {
            if (m.root.visible && data.mobs[m.id]?.hp === 0) {
                m.root.visible = false;
                actors.destroy(m);
            }
        }
        while (enemies.length < data.mobs.length) addMob(enemies.length, false);
        clock = data.clock;
        for (const [i, saved] of data.mobs.entries()) {
            const m = enemies[i];
            if (
                !saved ||
                !Number.isInteger(saved.hp) ||
                saved.hp < 0 ||
                saved.hp > m.spec.hp ||
                !validVec(saved.position) ||
                !validVec(saved.dir) ||
                !phases.includes(saved.phase) ||
                !Number.isFinite(saved.age) ||
                saved.age < 0 ||
                (saved.phase === 'enter' && (i < MAX_DUNGEON_MOBS || saved.age >= ENTRY_SECONDS)) ||
                !Number.isFinite(saved.cooldown) ||
                typeof saved.walking !== 'boolean' ||
                !Array.isArray(saved.struck) ||
                saved.struck.length > 256 ||
                !saved.struck.every(validId) ||
                (saved.seed &&
                    (!validId(saved.seed.attackerId) ||
                        !Number.isFinite(saved.seed.amount) ||
                        saved.seed.amount < 0 ||
                        !Number.isFinite(saved.seed.time) ||
                        saved.seed.time < 0))
            )
                throw Error('잘못된 던전 몹 상태');
            m.hp = saved.hp;
            m.root.position.fromArray(saved.position);
            m.dir.fromArray(saved.dir);
            m.root.rotation.y = Math.atan2(m.dir.x, m.dir.z);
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
                if (m.root.visible) registerMob(m);
                else actors.destroy(m);
            }
            m.warn.visible =
                m.root.visible &&
                (m.phase === 'windup' ||
                    (m.kind === 'lantern' && m.phase === 'recover' && m.age < 0.16));
            if (m.warn.visible) warnAt(m);
            m.art.animate({ ...m, clock });
        }
        for (const [i, b] of data.bolts.entries()) {
            if (
                !validVec(b.position) ||
                ![b.x, b.z, b.age, b.damage].every(Number.isFinite) ||
                b.age < 0 ||
                b.damage !== ROSTER.mushroom.damage
            )
                throw Error('잘못된 던전 투사체 상태');
            const old = bolts[i];
            if (old) {
                old.mesh.position.fromArray(b.position);
                Object.assign(old, { x: b.x, z: b.z, age: b.age, damage: b.damage });
            } else addBolt(b.position, b.x, b.z, b.age, b.damage);
        }
        for (const b of bolts.splice(data.bolts.length)) actors.removeEffect(b.mesh);
        resetDoors();
    }
    return {
        snapshot,
        restore,
        restart(sharedSeed) {
            route.restore({ seed: sharedSeed, path: [] });
            spawn();
        },
        get roomKey() {
            return route.key;
        },
        get active() {
            return !route.boss;
        },
        get depth() {
            return route.depth;
        },
        get remaining() {
            return remaining();
        },
        get activeMobs() {
            return aliveCount();
        },
        get reserves() {
            return reserves();
        },
        get entry() {
            return route.entry;
        },
        get roster() {
            return enemies.map((m) => m.kind);
        },
        nearest,
        damage,
        advance,
        constrain(p) {
            p.x = clamp(p.x, -ROOM_EDGE + 0.35, ROOM_EDGE - 0.35);
            p.z = clamp(p.z, -ROOM_EDGE + 0.35, ROOM_EDGE - 0.35);
            return p;
        },
        tryCross(bodies) {
            if (route.boss || remaining()) return null;
            const side = chooseDungeonDoor(route, bodies);
            if (side < 0 || !route.enter(side)) return null;
            spawn();
            return { boss: route.boss, entry: SIDES[route.entry] };
        },
    };
}

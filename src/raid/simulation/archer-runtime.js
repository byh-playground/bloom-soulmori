import { deterministicMath as fixedMath } from '../../vendor/gamekit/deterministic.js';
import { time, DUNGEON } from './rules.js';
import { dashDistanceAt } from './dash-motion.js';

function advanceRollRefill(unit, time) {
    if (unit.dashCharges >= unit.dash.charges) return;
    unit.dashCooldown = time.advance(unit.dashCooldown);
    if (!time.done(unit.dashCooldown)) return;
    unit.dashCharges++;
    unit.dashCooldown = unit.dashCharges < unit.dash.charges ? time.start(unit.dash.cooldownMs) : 0;
}

function stepFallenArcher({ updateDeathPose, revivePlayer }, u, simTick) {
    if (!u.isPlayer || u.deathTick === simTick) return;
    updateDeathPose(u);
    if (u.participant.phase !== 'reviving') return;
    u.reviveRemaining = time.advance(u.reviveRemaining);
    if (time.done(u.reviveRemaining)) revivePlayer(u);
}

function stepAirborne({ combat, setFlip, spawnDebris }, u, dir, dt) {
    u.airTime += dt;
    u.airVel -= combat.impact.gravity * dt;
    u.root.position.y += u.airVel * dt;
    u.root.position.addScaledVector(u.vel, dt);
    u.root.position.addScaledVector(dir, dt * 1.7);
    u.vel.multiplyScalar(fixedMath.exp(-1.3 * dt));
    const flip = u.airTime * 7.6;
    setFlip(u, flip);
    u.rig.rotation.z = fixedMath.sin(flip) * 0.23;
    if (u.root.position.y <= 0 && u.airVel < 0) {
        u.root.position.y = 0;
        u.airborne = false;
        u.airVel = 0;
        u.vel.multiplyScalar(0.22);
        u.landing = time.start(combat.impact.recoveryMs);
        setFlip(u, 0);
        u.rig.rotation.z = 0;
        spawnDebris(u.root.position, u.isUserSoul ? 0xc4b5fd : 0x86efac, 4, 3);
    }
}

function stepDash({ clamp, setFlip }, u) {
    const duration = u.dash.durationMs;
    const previous = time.elapsedMs(u.dashRemaining, duration) / duration;
    u.dashRemaining = time.advance(u.dashRemaining);
    const progress = clamp(time.elapsedMs(u.dashRemaining, duration) / duration, 0, 1);
    // Integrate the whole tick, including its last partial slice.
    const distance =
        (dashDistanceAt(progress) - dashDistanceAt(previous)) * u.dash.speed * (duration / 1000);
    u.root.position.addScaledVector(u.dashDirection, distance);
    u.root.position.y = fixedMath.sin(progress * Math.PI) * u.dash.height;
    setFlip(u, progress * Math.PI * 2);
    if (time.done(u.dashRemaining)) {
        u.root.position.y = 0;
        setFlip(u, 0);
    }
}

function stepGrounded({ setFlip }, u, dir, dt) {
    setFlip(u, 0);
    if (u.rig.rotation.z !== 0) u.rig.rotation.z = 0;
    const moveSpeed = u.moveSpeed * (u.landing > 0 ? 0.3 : 1);
    if (dir.lengthSq() > 0.001) {
        u.root.position.addScaledVector(dir, moveSpeed * dt);
        if (u.recoilAnim <= 0.1) u.root.rotation.y = fixedMath.atan2(dir.x, dir.z);
        u.walkTime += dt * 18 * dir.length();
        u.legL.rotation.x = fixedMath.sin(u.walkTime) * 0.75;
        u.legR.rotation.x = -u.legL.rotation.x;
        u.root.position.y = Math.abs(fixedMath.sin(u.walkTime)) * 0.14;
    } else {
        const f = Math.max(0, 1 - dt * 12);
        if (u.legL.rotation.x) u.legL.rotation.x *= f;
        if (u.legR.rotation.x) u.legR.rotation.x *= f;
        u.root.position.y *= f;
    }
    u.root.position.addScaledVector(u.vel, dt);
    u.vel.multiplyScalar(fixedMath.exp(-10 * dt));
}

function finishEmergence({ advanceEmergence }, u) {
    // Birth animation cannot override a physical hit or the player's dash.
    if (u.emergence && !u.airborne && !u.dashRemaining) advanceEmergence(u);
    else if (u.emergence) {
        u.emergence = 0;
        u.emergenceKind = null;
        u.rig.scale.setScalar(1);
    }
}

function finishArcherTick({ dungeon, combat, clamp, updateBow, killArcher }, u, dt) {
    if (dungeon?.active) dungeon.constrain(u.root.position);
    // Clamp before target checks. No passive HP farming/heal; lives and soul recovery are the progression loop.
    u.root.position.x = clamp(u.root.position.x, -combat.arenaEdge, combat.arenaEdge);
    u.root.position.z = clamp(u.root.position.z, -combat.arenaEdge, combat.arenaEdge);
    const profile = u.participant.profile;
    if (u.isPlayer && (profile.regen > 0 || profile.regenRatio > 0))
        u.hp = Math.min(u.maxHp, u.hp + (profile.regen + u.maxHp * profile.regenRatio) * dt);
    updateBow(u);
    if (u.isUserSoul) {
        u.soulRemaining = time.advance(u.soulRemaining);
        if (time.done(u.soulRemaining)) {
            u.hp = 0;
            killArcher(u);
        }
    }
}

export function stepRaidArcher(context, u, dt, simTick) {
    if (u.hp <= 0) {
        stepFallenArcher(context, u, simTick);
        return;
    }
    const { preview, isSoulEmerging, advanceEmergence, getInputDirection, getBotDirection } =
        context;
    u.impactProtection = time.advance(u.impactProtection);
    advanceRollRefill(u, time);
    u.dashVisualClock = time.advance(u.dashVisualClock);
    u.landing = time.advance(u.landing);
    u.recoilAnim = Math.max(0, u.recoilAnim - dt * 5.2);
    // All soul birth/recovery paths share the same non-combat materialization flight.
    if (isSoulEmerging(u)) {
        advanceEmergence(u);
        return;
    }
    const dir = u.isPlayer && !preview ? getInputDirection(u) : getBotDirection(u);
    if (dir.lengthSq() > 0.01 && !u.airborne && u.dashRemaining <= 0)
        u.lastMove.copy(dir).normalize();
    if (u.airborne) stepAirborne(context, u, dir, dt);
    else if (u.dashRemaining > 0) stepDash(context, u);
    else stepGrounded(context, u, dir, dt);
    finishEmergence(context, u);
    finishArcherTick(context, u, dt);
}

function pushAwayFromBoss({ dungeon, boss, nearestBody, combat }, a, p) {
    if (dungeon?.active || !(boss.hp > 0 && boss.root.position.y < 1.0)) return;
    const b = nearestBody(p),
        dx = p.x - b.x,
        dz = p.z - b.z,
        d = fixedMath.hypot(dx, dz),
        min = combat.bossRadius + 0.35;
    if (d < min) {
        const angle = d > 1e-5 ? fixedMath.atan2(dz, dx) : a.id * 2.4;
        p.x = b.x + fixedMath.cos(angle) * min;
        p.z = b.z + fixedMath.sin(angle) * min;
    }
}

function pushPair(p, q, unitGap, pairIndex) {
    const dx = q.x - p.x,
        dz = q.z - p.z;
    if (Math.abs(dx) > unitGap || Math.abs(dz) > unitGap) return;
    const d = fixedMath.hypot(dx, dz);
    if (d >= unitGap) return;
    const angle = d > 1e-5 ? fixedMath.atan2(dz, dx) : pairIndex * 2.4,
        push = (unitGap - d) * 0.5;
    const pushX = fixedMath.cos(angle) * push;
    const pushZ = fixedMath.sin(angle) * push;
    p.x -= pushX;
    p.z -= pushZ;
    q.x += pushX;
    q.z += pushZ;
}

export function resolveRaidCrowd(context) {
    const { units, isSoulEmerging, livingUnits, combat, clamp } = context;
    const unitGap = 0.88;
    for (let i = 0; i < units.length; i++) {
        const a = units[i];
        if (a.hp <= 0 || a.airborne || isSoulEmerging(a)) continue;
        const p = a.root.position;
        pushAwayFromBoss(context, a, p);
        if (a.dashRemaining > 0) continue;
        for (let j = i + 1; j < units.length; j++) {
            const b = units[j];
            if (b.hp <= 0 || b.airborne || b.dashRemaining > 0 || isSoulEmerging(b)) continue;
            pushPair(p, b.root.position, unitGap, i + j);
        }
    }
    for (const u of livingUnits()) {
        const p = u.root.position;
        p.x = clamp(p.x, -combat.arenaEdge, combat.arenaEdge);
        p.z = clamp(p.z, -combat.arenaEdge, combat.arenaEdge);
    }
}

function hasRescuer(players, fallen, planarDistance) {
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
export function advanceMainSouls({ players, planarDistance, revivePlayer }, simTick) {
    let ready;
    for (const fallen of players.values()) {
        if (
            fallen.participant.phase !== 'eliminated' ||
            !fallen.deathOrigin ||
            fallen.deathTick === simTick
        )
            continue;
        const assisted = hasRescuer(players, fallen, planarDistance);
        if (fallen.participant.advanceRescue(assisted)) (ready ??= []).push(fallen);
    }
    if (ready) for (const body of ready) revivePlayer(body);
}

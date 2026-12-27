import { deterministicMath as fixedMath } from '../../vendor/gamekit/deterministic.js';
import { time } from './rules.js';
import {
    chargeProgress,
    twinPoint,
    waveTouches,
    raidTarget,
    expeditionPattern,
} from './expedition.js';

function poseWindup(boss, a, t) {
    if (a.kind === 'SLAM') {
        boss.rightArmPivot.rotation.x = -0.35 - 1.75 * t;
        boss.torso.rotation.x = -0.12 * t;
    } else if (a.kind === 'LEAP') {
        boss.torso.position.y = 3.6 - 0.5 * t;
        boss.torso.rotation.x = 0.16 * t;
    } else if (a.kind === 'BOLT') {
        boss.leftArmPivot.rotation.x = -1.8 * t;
        boss.torso.rotation.x = -0.12 * t;
    } else {
        boss.rightArmPivot.rotation.z = -0.15 - 1.3 * t;
        boss.leftArmPivot.rotation.z = 0.22 + 1.28 * t;
        boss.root.rotation.y = a.yaw - 0.42 * t;
    }
}
function strikeCharge({ boss, hitCharge, twins, cue, spawnDebris, triggerShake }, a, p, old, t) {
    boss.root.position.lerpVectors(a.origin, a.point, chargeProgress(p, t));
    hitCharge(a, p, old, t);
    if (twins) hitCharge(a, p, old, t, true);
    if (time.done(a.clock)) {
        a.landed = true;
        cue('slam');
        for (const pos of twins ? [a.point, twinPoint(a.point)] : [a.point]) {
            spawnDebris(pos, 0xfbbf24, 18, 10);
        }
        triggerShake(0.38);
    }
}
function strikeWave({ livingUnits, planarDistance, hitUnit }, a, p, old, t) {
    for (const u of livingUnits()) {
        if (
            a.hitIds.has(u.id) ||
            !waveTouches(planarDistance(u.root.position, a.origin), old, t, p.radius)
        )
            continue;
        if (hitUnit(u, p.damage, a.origin, p.knockback, p.lift) || u.dashRemaining > 0)
            a.hitIds.add(u.id);
    }
}
function strikeSlam(
    { boss, telegraph, hitBossArea, spawnBossImpact, preview, spawnDebris, triggerShake },
    a,
    p,
    t,
) {
    boss.rightArmPivot.rotation.x = -2.1 + 2.75 * Math.min(1, t * 2.3);
    boss.torso.rotation.x = 0.15;
    if (t >= 0.38 && !a.landed) {
        a.landed = true;
        telegraph.visible = false;
        hitBossArea(a, a.point, p.radius);
        spawnBossImpact(a.point, p.radius, 0xf97316);
        spawnDebris(a.point, preview ? 0xcbd5e1 : 0xd5ba8c, preview ? 22 : 14, 12);
        triggerShake(0.55);
    }
}
function strikeLeap(
    { boss, telegraph, hitBossArea, spawnBossImpact, spawnDebris, triggerShake },
    a,
    p,
    t,
) {
    boss.root.position.lerpVectors(a.origin, a.point, t);
    boss.root.position.y = fixedMath.sin(Math.PI * t) * 3.5;
    boss.torso.position.y = 3.6;
    if (t >= 1 && !a.landed) {
        a.landed = true;
        boss.root.position.y = 0;
        telegraph.visible = false;
        hitBossArea(a, a.point, p.radius);
        spawnBossImpact(a.point, p.radius, 0xf97316);
        spawnDebris(a.point, 0xcbd5e1, 28, 12);
        triggerShake(0.82);
    }
}
function strikeBolt({ boss, landVolley }, a, old, t) {
    boss.leftArmPivot.rotation.x = -1.8 + 2.15 * Math.min(1, t * 3);
    landVolley(a, old, t);
}
function strikeSweep({ boss, showSweepWind, hitSweptArms, triggerShake }, a, p, old, t) {
    const base = a.yaw - 0.42,
        arc = Math.PI * 2 * p.turns;
    const before = base + arc * old,
        after = base + arc * t;
    boss.root.rotation.y = after;
    boss.rightArmPivot.rotation.z = -1.45;
    boss.leftArmPivot.rotation.z = 1.5;
    // Visualize exactly the swept bands, not a simultaneous circular hit.
    showSweepWind(a, before, after);
    hitSweptArms(a, before, after);
    if (!a.landed) {
        a.landed = true;
        triggerShake(0.22);
    }
}
function recoverPattern({ THREE, boss, combat }, a, dt) {
    const f = Math.min(1, dt * 11);
    boss.rightArmPivot.rotation.x = THREE.MathUtils.lerp(boss.rightArmPivot.rotation.x, -0.35, f);
    boss.rightArmPivot.rotation.z = THREE.MathUtils.lerp(boss.rightArmPivot.rotation.z, -0.15, f);
    boss.leftArmPivot.rotation.z = THREE.MathUtils.lerp(boss.leftArmPivot.rotation.z, 0.22, f);
    boss.leftArmPivot.rotation.x = THREE.MathUtils.lerp(boss.leftArmPivot.rotation.x, 0, f);
    boss.torso.rotation.x = THREE.MathUtils.lerp(boss.torso.rotation.x, 0, f);
    boss.torso.position.y = THREE.MathUtils.lerp(boss.torso.position.y, 3.6, f);
    if (time.done(a.clock)) {
        boss.state = 'IDLE';
        boss.stateTimer = time.start(
            boss.phase2 ? combat.bossPhase2IdleDelayMs : combat.bossIdleDelayMs,
        );
        boss.action = null;
    }
}

function activateWindup(context, a, p, elapsed) {
    const { boss, clamp, telegraph, impactColor, showWarning, cue, spawnShockwaveRing } = context;
    const t = clamp(elapsed / p.windupMs, 0, 1);
    showWarning(a);
    poseWindup(boss, a, t);
    if (time.done(a.clock)) {
        a.phase = 'ACTIVE';
        if (p.turns > 0) cue('slam');
        a.clock = time.start(p.activeMs);
        // Keep the range boundary until the strike / rotation is over.
        telegraph.visible = a.kind !== 'BOLT';
        if (a.kind === 'BOLT') spawnShockwaveRing(a.origin, 2.5, impactColor);
    }
}

function advanceStrike(context, a, p, previous, elapsed) {
    const { clamp, telegraph, sweepWind, wave, charge } = context;
    const t = clamp(elapsed / p.activeMs, 0, 1),
        old = clamp(previous / p.activeMs, 0, 1);
    if (charge && a.kind === 'LEAP') strikeCharge(context, a, p, old, t);
    else if (wave && a.kind === 'SPIN') strikeWave(context, a, p, old, t);
    else if (a.kind === 'SLAM') strikeSlam(context, a, p, t);
    else if (a.kind === 'LEAP') strikeLeap(context, a, p, t);
    else if (a.kind === 'BOLT') strikeBolt(context, a, old, t);
    else strikeSweep(context, a, p, old, t);
    if (time.done(a.clock)) {
        a.phase = 'RECOVER';
        a.clock = time.start(p.recoveryMs);
        telegraph.visible = false;
        sweepWind.visible = false;
    }
}

function advanceAction(context, dt) {
    const { boss } = context;
    const a = boss.action,
        p = a.pattern;
    const phaseMs =
        a.phase === 'WINDUP' ? p.windupMs : a.phase === 'ACTIVE' ? p.activeMs : p.recoveryMs;
    const previous = time.elapsedMs(a.clock, phaseMs);
    a.clock = time.advance(a.clock);
    const elapsed = time.elapsedMs(a.clock, phaseMs);
    if (a.phase === 'WINDUP') activateWindup(context, a, p, elapsed);
    else if (a.phase === 'ACTIVE') advanceStrike(context, a, p, previous, elapsed);
    else recoverPattern(context, a, dt);
}

function deadPose({ THREE, boss }, dt) {
    boss.root.position.y = Math.max(0, boss.root.position.y - 10 * dt);
    boss.torso.rotation.x = THREE.MathUtils.lerp(boss.torso.rotation.x, 1.05, Math.min(1, dt * 4));
    boss.torso.position.y = THREE.MathUtils.lerp(boss.torso.position.y, 2.0, Math.min(1, dt * 4));
}

function recoverStagger({ THREE, boss, combat, wave, twins, beginBossPattern, nearestUnit }, dt) {
    boss.torso.rotation.x = THREE.MathUtils.lerp(boss.torso.rotation.x, 0.94, Math.min(1, dt * 8));
    boss.torso.position.y = THREE.MathUtils.lerp(boss.torso.position.y, 2.35, Math.min(1, dt * 7));
    boss.downTimer = time.advance(boss.downTimer);
    if (boss.downTimer <= 0) {
        boss.torso.position.y = 3.6;
        boss.torso.rotation.x = 0;
        boss.staggerCooldown = time.start(combat.stagger.cooldownMs);
        beginBossPattern(wave ? 'SPIN' : twins ? 'LEAP' : 'SWEEP', nearestUnit().unit, true);
    }
}

function startStagger({ THREE, boss, combat, telegraph, spawnComicText, triggerShake }) {
    boss.state = 'DOWN';
    boss.action = null;
    boss.downTimer = time.start(combat.stagger.downMs);
    boss.staggerDamage = 0;
    telegraph.visible = false;
    spawnComicText(
        boss.root.position.clone().add(new THREE.Vector3(0, 3, 0)),
        '자세 붕괴!',
        '#fde047',
        '24px',
    );
    triggerShake(0.55);
}

function canStagger(boss, { stagger }) {
    return (
        boss.staggerCooldown <= 0 &&
        boss.staggerDamage >= boss.maxHp * stagger.fraction &&
        (!boss.action || boss.action.phase === 'RECOVER')
    );
}
function chooseExpeditionAttack(
    {
        boss,
        form,
        players,
        combat,
        planarDistance,
        nextPattern,
        charge,
        castCount,
        beginBossPattern,
    },
    unit,
    dist,
) {
    const target = raidTarget(players.values(), boss.basicCount) ?? unit;
    const distance = planarDistance(target.root.position, boss.root.position);
    let move = expeditionPattern(form, boss.specialCount++, distance <= 6.8, boss.phase2);
    // Don't spend a close attack in empty space after a moving target has escaped.
    if (
        (move === 'SLAM' && distance > 6.8) ||
        (move === 'SWEEP' && dist > nextPattern(move).pattern.radius)
    ) {
        move = 'BOLT';
    }
    if (
        move === 'LEAP' &&
        !charge &&
        distance > combat.leapReach + nextPattern(move).pattern.radius
    )
        move = 'BOLT';
    // A failed close-range choice can fall next to a scheduled
    // volley. Close the gap instead of chaining ranged casts.
    if (move === 'BOLT' && castCount() > 0 && boss.sinceVolley === 0) move = 'LEAP';
    if ((move === 'LEAP' || move === 'BOLT') && target.isPlayer) boss.basicCount = target.id + 1;
    beginBossPattern(move, target);
}

function chooseRangedTarget({ boss, combat, livingUnits, planarDistance, players }, fallback) {
    // Prefer the living player outside close range; otherwise choose the farthest living fighter.
    let far = null,
        farDistance = combat.rangedMinDistance;
    for (const candidate of livingUnits()) {
        const d = planarDistance(candidate.root.position, boss.root.position);
        if (d >= farDistance) {
            far = candidate;
            farDistance = d;
        }
    }
    // Prefer a living body independently of the local player's camera/identity.
    let bodyDistance = combat.rangedMinDistance;
    for (const candidate of players.values()) {
        const d = planarDistance(candidate.root.position, boss.root.position);
        if (candidate.hp > 0 && d >= bodyDistance) {
            far = candidate;
            bodyDistance = d;
        }
    }
    if (!far && boss.sinceVolley >= 3) far = raidTarget(players.values(), 0) ?? fallback;
    return far;
}

function startBearAttack(context, unit, dist, close) {
    const { boss, beginBossPattern } = context;
    if (time.done(boss.rangedCooldown)) {
        const target = chooseRangedTarget(context, unit);
        if (target) {
            beginBossPattern('BOLT', target);
            return true;
        }
    }
    if (dist <= 6.8) {
        if (boss.basicCount >= 1 && close >= 2) {
            boss.specialCount++;
            boss.basicCount = 0;
            beginBossPattern(boss.specialCount % 2 === 1 ? 'SPIN' : 'SWEEP', unit);
            return true;
        }
        boss.basicCount++;
        beginBossPattern('SLAM', unit);
        return true;
    }
    if (dist > 8.2) {
        beginBossPattern('LEAP', unit);
        return true;
    }
    return false;
}

function chaseBossTarget({ boss, toward, clamp, combat }, unit, dist, dt, simTimeMs) {
    if (dist > 4.5) {
        const dir = toward(boss.root.position, unit.root.position).normalize();
        boss.root.rotation.y = fixedMath.atan2(dir.x, dir.z);
        const spd = combat.bossMoveSpeed * (boss.phase2 ? 1.12 : 1.0);
        boss.root.position.addScaledVector(dir, dt * spd);
        boss.root.position.x = clamp(boss.root.position.x, -combat.bossEdge, combat.bossEdge);
        boss.root.position.z = clamp(boss.root.position.z, -combat.bossEdge, combat.bossEdge);
        boss.leftLeg.rotation.x = fixedMath.sin(simTimeMs * 0.009) * 0.32;
        boss.rightLeg.rotation.x = -boss.leftLeg.rotation.x;
    } else {
        boss.leftLeg.rotation.x *= Math.max(0, 1 - dt * 10);
        boss.rightLeg.rotation.x *= Math.max(0, 1 - dt * 10);
    }
}

export function stepRaidBoss(context, dt, simTimeMs) {
    const { THREE, boss, bossCoreLight, combat, form, nearestUnit, livingUnits, planarDistance } =
        context;
    boss.staggerCooldown = time.advance(boss.staggerCooldown);
    boss.rangedCooldown = time.advance(boss.rangedCooldown);
    boss.hitReaction = time.advance(boss.hitReaction);
    boss.torso.rotation.z =
        boss.hitReaction > 0
            ? fixedMath.sin(time.remainingMs(boss.hitReaction) * 0.095) * 0.025
            : 0;
    boss.drillBit.rotation.y += dt * (boss.action?.phase === 'WINDUP' ? 16 : 7);
    boss.coreMesh.rotation.y += dt * 2.2;
    boss.coreMesh.rotation.x += dt * 1.4;
    bossCoreLight.position.copy(boss.root.position).add(new THREE.Vector3(0, 3.5, 0));

    if (boss.state === 'DEAD') {
        deadPose(context, dt);
        return;
    }
    if (boss.state === 'DOWN') {
        recoverStagger(context, dt);
        return;
    }
    if (canStagger(boss, combat)) {
        startStagger(context);
        return;
    }
    if (boss.action) {
        advanceAction(context, dt);
        return;
    }
    boss.torso.position.y = 3.6 + fixedMath.sin(simTimeMs * 0.004) * 0.09;
    boss.stateTimer = time.advance(boss.stateTimer);
    const { unit, dist } = nearestUnit();
    if (!unit) return;
    const close = livingUnits().filter(
        (u) => planarDistance(u.root.position, boss.root.position) < 6.8,
    ).length;

    if (time.done(boss.stateTimer)) {
        if (form !== 'bear') {
            chooseExpeditionAttack(context, unit, dist);
            return;
        }
        if (startBearAttack(context, unit, dist, close)) return;
    }
    chaseBossTarget(context, unit, dist, dt, simTimeMs);
}

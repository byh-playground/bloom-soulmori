import { CastVariation } from './pattern-variants.js';
import { VolleyPattern } from './volley.js';
import { deterministicMath as fixedMath } from '../../vendor/gamekit/deterministic.js';
import { time } from './rules.js';
import { ExpeditionContact, ExpeditionTactics } from './expedition.js';

export class RaidBoss {
    constructor(THREE, tierCombat, launchSeed) {
        this.root = new THREE.Group();
        this.torso = new THREE.Group();
        this.head = new THREE.Group();
        this.leftLeg = new THREE.Group();
        this.rightLeg = new THREE.Group();
        this.rightArmPivot = new THREE.Group();
        this.drillBit = new THREE.Group();
        this.leftArmPivot = new THREE.Group();
        this.coreMesh = null;
        this.armorChunks = [];
        this.hp = tierCombat.hp;
        this.maxHp = tierCombat.hp;
        this.phase2 = false;
        this.hitReaction = 0;
        this.state = 'IDLE';
        this.stateTimer = 0;
        this.rangedCooldown = 0;
        this.sinceVolley = 0;
        this.action = null;
        this.basicCount = 0;
        this.specialCount = 0;
        this.patternSeed = launchSeed;
        this.lastRoll = {};
        this.staggerDamage = 0;
        this.staggerCooldown = 0;
        this.downTimer = 0;
    }
    reseedPattern(seed) {
        this.patternSeed = seed;
    }
    restoreActionPattern(form, combat) {
        if (this.action) {
            this.action.pattern = CastVariation.resolvePattern(
                combat.bossPatterns[this.action.kind],
                this.action.roll ?? 0.5,
            );
            if (this.action.kind === 'BOLT')
                this.action.volley = VolleyPattern.createVolley(
                    form,
                    this.action,
                    combat.arenaEdge,
                );
        }
    }
    primeSolo() {
        this.stateTimer = time.start(550);
    }
    attachVolley({ twins, players, form, combat }, target) {
        if (twins) {
            const other = ExpeditionTactics.raidTarget(
                Array.from(players.values()).filter((body) => body !== target && !body.offline),
                this.basicCount,
            );
            if (other) {
                this.action.secondaryPoint = other.root.position.clone();
                this.action.secondaryPoint.y = 0;
            }
        }
        this.action.volley = VolleyPattern.createVolley(form, this.action, combat.arenaEdge);
    }

    beginCast(kind, roll, p, rising, options, target, ledger, aim) {
        const { combat } = options;
        this.lastRoll[kind] = roll;
        const { origin, point, direction } = aim();
        if (kind === 'BOLT') {
            this.rangedCooldown = time.start(combat.rangedCooldownMs);
            this.sinceVolley = 0;
        } else this.sinceVolley++;

        const yaw = fixedMath.atan2(direction.x, direction.z);
        this.root.rotation.y = yaw;
        this.action = {
            kind,
            roll,
            pattern: p,
            phase: 'WINDUP',
            clock: time.start(p.windupMs),
            origin,
            point,
            yaw,
            hitIds: new Set(),
            id: ledger.nextCast(),
            rising,
            landed: false,
        };
        if (kind === 'BOLT') this.attachVolley(options, target);
        this.state = 'PATTERN';
    }
    loseHealth(damage) {
        this.hp = Math.max(0, this.hp - damage);
    }
    die() {
        this.state = 'DEAD';
        this.action = null;
        this.stateTimer = 0;
    }
    enterPhaseTwo() {
        if (this.phase2 || this.hp > this.maxHp * 0.55 || this.hp <= 0) return false;
        this.phase2 = true;
        return true;
    }
    registerImpact(damage, staggerFraction, isScatter, player) {
        if (this.state !== 'DOWN') {
            this.staggerDamage = Math.min(
                this.maxHp * staggerFraction,
                this.staggerDamage + damage * (isScatter ? 1.25 : 0.85),
            );
        }
        if (player && isScatter && this.hitReaction <= 0) this.hitReaction = time.start(40);
    }
    #poseWindup(a, t) {
        if (a.kind === 'SLAM') {
            this.rightArmPivot.rotation.x = -0.35 - 1.75 * t;
            this.torso.rotation.x = -0.12 * t;
        } else if (a.kind === 'LEAP') {
            this.torso.position.y = 3.6 - 0.5 * t;
            this.torso.rotation.x = 0.16 * t;
        } else if (a.kind === 'BOLT') {
            this.leftArmPivot.rotation.x = -1.8 * t;
            this.torso.rotation.x = -0.12 * t;
        } else {
            this.rightArmPivot.rotation.z = -0.15 - 1.3 * t;
            this.leftArmPivot.rotation.z = 0.22 + 1.28 * t;
            this.root.rotation.y = a.yaw - 0.42 * t;
        }
    }
    #strikeCharge({ hitCharge, twins, cue, spawnDebris, triggerShake }, a, p, old, t) {
        this.root.position.lerpVectors(a.origin, a.point, ExpeditionContact.chargeProgress(p, t));
        hitCharge(a, p, old, t);
        if (twins) hitCharge(a, p, old, t, true);
        if (time.done(a.clock)) {
            a.landed = true;
            cue('slam');
            for (const pos of twins ? [a.point, ExpeditionContact.twinPoint(a.point)] : [a.point]) {
                spawnDebris(pos, 0xfbbf24, 18, 10);
            }
            triggerShake(0.38);
        }
    }
    #strikeWave({ livingUnits, planarDistance, hitUnit }, a, p, old, t) {
        for (const u of livingUnits()) {
            if (
                a.hitIds.has(u.id) ||
                !ExpeditionContact.waveTouches(
                    planarDistance(u.root.position, a.origin),
                    old,
                    t,
                    p.radius,
                )
            )
                continue;
            if (hitUnit(u, p.damage, a.origin, p.knockback, p.lift) || u.dashRemaining > 0)
                a.hitIds.add(u.id);
        }
    }
    #strikeSlam(
        { telegraph, hitBossArea, spawnBossImpact, preview, spawnDebris, triggerShake },
        a,
        p,
        t,
    ) {
        this.rightArmPivot.rotation.x = -2.1 + 2.75 * Math.min(1, t * 2.3);
        this.torso.rotation.x = 0.15;
        if (t >= 0.38 && !a.landed) {
            a.landed = true;
            telegraph.visible = false;
            hitBossArea(a, a.point, p.radius);
            spawnBossImpact(a.point, p.radius, 0xf97316);
            spawnDebris(a.point, preview ? 0xcbd5e1 : 0xd5ba8c, preview ? 22 : 14, 12);
            triggerShake(0.55);
        }
    }
    #strikeLeap({ telegraph, hitBossArea, spawnBossImpact, spawnDebris, triggerShake }, a, p, t) {
        this.root.position.lerpVectors(a.origin, a.point, t);
        this.root.position.y = fixedMath.sin(Math.PI * t) * 3.5;
        this.torso.position.y = 3.6;
        if (t >= 1 && !a.landed) {
            a.landed = true;
            this.root.position.y = 0;
            telegraph.visible = false;
            hitBossArea(a, a.point, p.radius);
            spawnBossImpact(a.point, p.radius, 0xf97316);
            spawnDebris(a.point, 0xcbd5e1, 28, 12);
            triggerShake(0.82);
        }
    }
    #strikeBolt({ landVolley }, a, old, t) {
        this.leftArmPivot.rotation.x = -1.8 + 2.15 * Math.min(1, t * 3);
        landVolley(a, old, t);
    }
    #strikeSweep({ showSweepWind, hitSweptArms, triggerShake }, a, p, old, t) {
        const base = a.yaw - 0.42,
            arc = Math.PI * 2 * p.turns;
        const before = base + arc * old,
            after = base + arc * t;
        this.root.rotation.y = after;
        this.rightArmPivot.rotation.z = -1.45;
        this.leftArmPivot.rotation.z = 1.5;
        // Visualize exactly the swept bands, not a simultaneous circular hit.
        showSweepWind(a, before, after);
        hitSweptArms(a, before, after);
        if (!a.landed) {
            a.landed = true;
            triggerShake(0.22);
        }
    }
    #recoverPattern({ THREE, combat }, a, dt) {
        const f = Math.min(1, dt * 11);
        this.rightArmPivot.rotation.x = THREE.MathUtils.lerp(
            this.rightArmPivot.rotation.x,
            -0.35,
            f,
        );
        this.rightArmPivot.rotation.z = THREE.MathUtils.lerp(
            this.rightArmPivot.rotation.z,
            -0.15,
            f,
        );
        this.leftArmPivot.rotation.z = THREE.MathUtils.lerp(this.leftArmPivot.rotation.z, 0.22, f);
        this.leftArmPivot.rotation.x = THREE.MathUtils.lerp(this.leftArmPivot.rotation.x, 0, f);
        this.torso.rotation.x = THREE.MathUtils.lerp(this.torso.rotation.x, 0, f);
        this.torso.position.y = THREE.MathUtils.lerp(this.torso.position.y, 3.6, f);
        if (time.done(a.clock)) {
            this.state = 'IDLE';
            this.stateTimer = time.start(
                this.phase2 ? combat.bossPhase2IdleDelayMs : combat.bossIdleDelayMs,
            );
            this.action = null;
        }
    }

    #activateWindup(context, a, p, elapsed) {
        const { clamp, telegraph, impactColor, showWarning, cue, spawnShockwaveRing } = context;
        const t = clamp(elapsed / p.windupMs, 0, 1);
        showWarning(a);
        this.#poseWindup(a, t);
        if (time.done(a.clock)) {
            a.phase = 'ACTIVE';
            if (p.turns > 0) cue('slam');
            a.clock = time.start(p.activeMs);
            // Keep the range boundary until the strike / rotation is over.
            telegraph.visible = a.kind !== 'BOLT';
            if (a.kind === 'BOLT') spawnShockwaveRing(a.origin, 2.5, impactColor);
        }
    }

    #advanceStrike(context, a, p, previous, elapsed) {
        const { clamp, telegraph, sweepWind, wave, charge } = context;
        const t = clamp(elapsed / p.activeMs, 0, 1),
            old = clamp(previous / p.activeMs, 0, 1);
        if (charge && a.kind === 'LEAP') this.#strikeCharge(context, a, p, old, t);
        else if (wave && a.kind === 'SPIN') this.#strikeWave(context, a, p, old, t);
        else if (a.kind === 'SLAM') this.#strikeSlam(context, a, p, t);
        else if (a.kind === 'LEAP') this.#strikeLeap(context, a, p, t);
        else if (a.kind === 'BOLT') this.#strikeBolt(context, a, old, t);
        else this.#strikeSweep(context, a, p, old, t);
        if (time.done(a.clock)) {
            a.phase = 'RECOVER';
            a.clock = time.start(p.recoveryMs);
            telegraph.visible = false;
            sweepWind.visible = false;
        }
    }

    #advanceAction(context, dt) {
        const a = this.action,
            p = a.pattern;
        const phaseMs =
            a.phase === 'WINDUP' ? p.windupMs : a.phase === 'ACTIVE' ? p.activeMs : p.recoveryMs;
        const previous = time.elapsedMs(a.clock, phaseMs);
        a.clock = time.advance(a.clock);
        const elapsed = time.elapsedMs(a.clock, phaseMs);
        if (a.phase === 'WINDUP') this.#activateWindup(context, a, p, elapsed);
        else if (a.phase === 'ACTIVE') this.#advanceStrike(context, a, p, previous, elapsed);
        else this.#recoverPattern(context, a, dt);
    }

    #deadPose({ THREE, boss }, dt) {
        this.root.position.y = Math.max(0, this.root.position.y - 10 * dt);
        this.torso.rotation.x = THREE.MathUtils.lerp(
            this.torso.rotation.x,
            1.05,
            Math.min(1, dt * 4),
        );
        this.torso.position.y = THREE.MathUtils.lerp(
            this.torso.position.y,
            2.0,
            Math.min(1, dt * 4),
        );
    }

    #recoverStagger({ THREE, combat, wave, twins, beginBossPattern, nearestUnit }, dt) {
        this.torso.rotation.x = THREE.MathUtils.lerp(
            this.torso.rotation.x,
            0.94,
            Math.min(1, dt * 8),
        );
        this.torso.position.y = THREE.MathUtils.lerp(
            this.torso.position.y,
            2.35,
            Math.min(1, dt * 7),
        );
        this.downTimer = time.advance(this.downTimer);
        if (this.downTimer <= 0) {
            this.torso.position.y = 3.6;
            this.torso.rotation.x = 0;
            this.staggerCooldown = time.start(combat.stagger.cooldownMs);
            beginBossPattern(wave ? 'SPIN' : twins ? 'LEAP' : 'SWEEP', nearestUnit().unit, true);
        }
    }

    #startStagger({ THREE, combat, telegraph, spawnComicText, triggerShake }) {
        this.state = 'DOWN';
        this.action = null;
        this.downTimer = time.start(combat.stagger.downMs);
        this.staggerDamage = 0;
        telegraph.visible = false;
        spawnComicText(
            this.root.position.clone().add(new THREE.Vector3(0, 3, 0)),
            '자세 붕괴!',
            '#fde047',
            '24px',
        );
        triggerShake(0.55);
    }

    #canStagger({ stagger }) {
        return (
            this.staggerCooldown <= 0 &&
            this.staggerDamage >= this.maxHp * stagger.fraction &&
            (!this.action || this.action.phase === 'RECOVER')
        );
    }
    #chooseExpeditionAttack(
        { form, players, combat, planarDistance, nextPattern, charge, castCount, beginBossPattern },
        unit,
        dist,
    ) {
        const target = ExpeditionTactics.raidTarget(players.values(), this.basicCount) ?? unit;
        const distance = planarDistance(target.root.position, this.root.position);
        let move = ExpeditionTactics.expeditionPattern(
            form,
            this.specialCount++,
            distance <= 6.8,
            this.phase2,
        );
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
        if (move === 'BOLT' && castCount() > 0 && this.sinceVolley === 0) move = 'LEAP';
        if ((move === 'LEAP' || move === 'BOLT') && target.isPlayer)
            this.basicCount = target.id + 1;
        beginBossPattern(move, target);
    }

    #chooseRangedTarget({ combat, livingUnits, planarDistance, players }, fallback) {
        // Prefer the living player outside close range; otherwise choose the farthest living fighter.
        let far = null,
            farDistance = combat.rangedMinDistance;
        for (const candidate of livingUnits()) {
            const d = planarDistance(candidate.root.position, this.root.position);
            if (d >= farDistance) {
                far = candidate;
                farDistance = d;
            }
        }
        // Prefer a living body independently of the local player's camera/identity.
        let bodyDistance = combat.rangedMinDistance;
        for (const candidate of players.values()) {
            const d = planarDistance(candidate.root.position, this.root.position);
            if (candidate.hp > 0 && d >= bodyDistance) {
                far = candidate;
                bodyDistance = d;
            }
        }
        if (!far && this.sinceVolley >= 3)
            far = ExpeditionTactics.raidTarget(players.values(), 0) ?? fallback;
        return far;
    }

    #startBearAttack(context, unit, dist, close) {
        const { beginBossPattern } = context;
        if (time.done(this.rangedCooldown)) {
            const target = this.#chooseRangedTarget(context, unit);
            if (target) {
                beginBossPattern('BOLT', target);
                return true;
            }
        }
        if (dist <= 6.8) {
            if (this.basicCount >= 1 && close >= 2) {
                this.specialCount++;
                this.basicCount = 0;
                beginBossPattern(this.specialCount % 2 === 1 ? 'SPIN' : 'SWEEP', unit);
                return true;
            }
            this.basicCount++;
            beginBossPattern('SLAM', unit);
            return true;
        }
        if (dist > 8.2) {
            beginBossPattern('LEAP', unit);
            return true;
        }
        return false;
    }

    #chaseBossTarget({ toward, clamp, combat }, unit, dist, dt, simTimeMs) {
        if (dist > 4.5) {
            const dir = toward(this.root.position, unit.root.position).normalize();
            this.root.rotation.y = fixedMath.atan2(dir.x, dir.z);
            const spd = combat.bossMoveSpeed * (this.phase2 ? 1.12 : 1.0);
            this.root.position.addScaledVector(dir, dt * spd);
            this.root.position.x = clamp(this.root.position.x, -combat.bossEdge, combat.bossEdge);
            this.root.position.z = clamp(this.root.position.z, -combat.bossEdge, combat.bossEdge);
            this.leftLeg.rotation.x = fixedMath.sin(simTimeMs * 0.009) * 0.32;
            this.rightLeg.rotation.x = -this.leftLeg.rotation.x;
        } else {
            this.leftLeg.rotation.x *= Math.max(0, 1 - dt * 10);
            this.rightLeg.rotation.x *= Math.max(0, 1 - dt * 10);
        }
    }

    advance(context, dt, simTimeMs) {
        const { THREE, bossCoreLight, combat, form, nearestUnit, livingUnits, planarDistance } =
            context;
        this.staggerCooldown = time.advance(this.staggerCooldown);
        this.rangedCooldown = time.advance(this.rangedCooldown);
        this.hitReaction = time.advance(this.hitReaction);
        this.torso.rotation.z =
            this.hitReaction > 0
                ? fixedMath.sin(time.remainingMs(this.hitReaction) * 0.095) * 0.025
                : 0;
        this.drillBit.rotation.y += dt * (this.action?.phase === 'WINDUP' ? 16 : 7);
        this.coreMesh.rotation.y += dt * 2.2;
        this.coreMesh.rotation.x += dt * 1.4;
        bossCoreLight.position.copy(this.root.position).add(new THREE.Vector3(0, 3.5, 0));

        if (this.state === 'DEAD') {
            this.#deadPose(context, dt);
            return;
        }
        if (this.state === 'DOWN') {
            this.#recoverStagger(context, dt);
            return;
        }
        if (this.#canStagger(combat)) {
            this.#startStagger(context);
            return;
        }
        if (this.action) {
            this.#advanceAction(context, dt);
            return;
        }
        this.torso.position.y = 3.6 + fixedMath.sin(simTimeMs * 0.004) * 0.09;
        this.stateTimer = time.advance(this.stateTimer);
        const { unit, dist } = nearestUnit();
        if (!unit) return;
        const close = livingUnits().filter(
            (u) => planarDistance(u.root.position, this.root.position) < 6.8,
        ).length;

        if (time.done(this.stateTimer)) {
            if (form !== 'bear') {
                this.#chooseExpeditionAttack(context, unit, dist);
                return;
            }
            if (this.#startBearAttack(context, unit, dist, close)) return;
        }
        this.#chaseBossTarget(context, unit, dist, dt, simTimeMs);
    }
}

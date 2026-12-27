import { DASH_ROLL_RECOVERY_MS } from './dash-roll.js';
import { DUNGEON, SOUL_AI } from './simulation/rules.js';

import { deterministicMath as fixedMath } from '../vendor/gamekit/deterministic.js';
import { time, RaidCombatRules } from './simulation/rules.js';
import { DashMotion } from './simulation/dash-motion.js';
import { RaidDamageableBody } from './raid-damageable-body.js';

// A live archer owns its locomotion. Snapshot serializers still enumerate the same own data fields.
export class RaidArcher extends RaidDamageableBody {
    reuseCheckpointParticipant(participant) {
        this.participant = participant;
        this.dash = RaidCombatRules.createDashRules(participant.profile, this.specialty);
    }

    updateBow({ isSoulEmerging, findBowTarget, clamp, fireBowVolley }) {
        if (this.airborne || this.dashRemaining > 0 || isSoulEmerging(this)) return;
        const target = findBowTarget(this);
        if (!target) {
            this.shotCharge = Math.min(
                this.shotCharge,
                time.start(Math.round(this.attackIntervalMs * 0.4)),
            );
            this.bowString.position.z = -0.28;
            this.nockedArrow.position.z = 0.15;
            this.nockedArrow.visible = true;
            return;
        }
        this.shotCharge = time.charge(this.shotCharge, this.attackIntervalMs);
        const drawProgress = clamp(this.shotCharge / time.start(this.attackIntervalMs), 0, 1);
        const pull = this.recoilAnim > 0 ? -0.15 * this.recoilAnim : drawProgress * 0.28;
        this.bowString.position.z = -0.28 - pull;
        this.nockedArrow.position.z = 0.15 - pull;
        this.nockedArrow.visible = this.recoilAnim < 0.25;
        this.armR.position.z = 0.1 - pull * 0.9;
        this.bowPivot.position.z = 0.52 - this.recoilAnim * 0.16;
        if (time.charged(this.shotCharge, this.attackIntervalMs)) {
            this.shotCharge = time.spend(this.shotCharge, this.attackIntervalMs);
            fireBowVolley(this, target);
        }
    }
    nextBowShot(yaw, scatterEvery) {
        this.root.rotation.y = yaw;
        this.shotCount = (this.shotCount + 1) % (this.specialty?.every ?? scatterEvery);
        return this.shotCount === 0;
    }
    markShot(scatter) {
        this.lastShotScatter = scatter;
    }
    setRecoil(value) {
        this.recoilAnim = value;
    }
    advanceSeedClock() {
        this.seedClock = time.advance(this.seedClock);
        return time.done(this.seedClock);
    }
    updateResonanceStill(maxMs, stepMs) {
        const { moveX, moveY } = this.participant;
        this.resonanceStillMs =
            !this.offline &&
            this.hp > 0 &&
            !this.airborne &&
            this.dashRemaining <= 0 &&
            !this.emergenceKind &&
            !moveX &&
            !moveY
                ? Math.min(maxMs, this.resonanceStillMs + stepMs)
                : 0;
    }
    setOffline(value) {
        this.offline = value;
        this.participant.neutralize();
    }
    orientBornSoul(direction) {
        this.lastMove.copy(direction);
        this.root.rotation.y = fixedMath.atan2(direction.x, direction.z);
    }
    setNickname(nickname) {
        this.nickname = nickname;
    }
    gainResonance(capacity) {
        this.resonanceCharge = Math.min(capacity, this.resonanceCharge + 1);
    }

    spendResonance() {
        this.resonanceCharge = 0;
    }

    markSeed(durationMs, damage) {
        this.seedClock = time.start(durationMs);
        this.seedDamage = damage;
    }

    enterRoom(destination, dungeon) {
        const shift = destination.clone().sub(this.root.position);
        for (const anchor of [this.birthOrigin, this.emergenceTarget, this.deathOrigin])
            if (anchor) dungeon.constrain(anchor.add(shift));
        this.root.position.copy(destination);
        this.vel.set(0, 0, 0);
        this.airVel = 0;
        this.dashRemaining = 0;
        this.dashVisualClock = 0;
        this.airborne = false;
        this.rig.rotation.set(0, 0, 0);
        this.setFlip(0);
    }

    startDash(requestedDir) {
        const d = requestedDir && requestedDir.lengthSq() > 0.01 ? requestedDir : this.lastMove;
        this.dashDirection.copy(d).normalize();
        this.dashRemaining = time.start(this.dash.durationMs);
        this.spendRoll(time);
        this.dashVisualClock = time.start(this.dash.durationMs + DASH_ROLL_RECOVERY_MS);
        this.root.rotation.y = fixedMath.atan2(this.dashDirection.x, this.dashDirection.z);
    }

    static #freshActions(THREE, dash) {
        return {
            shotCharge: 0,
            shotCount: 0,
            resonanceCharge: 0,
            resonanceStillMs: 0,
            recoilAnim: 0,
            lastShotScatter: false,
            dashCharges: dash.charges,
            dashCooldown: 0,
            dashVisualClock: 0,
            seedClock: 0,
            seedDamage: 0,
            dashRemaining: 0,
            dashDirection: new THREE.Vector3(0, 0, -1),
            lastMove: new THREE.Vector3(0, 0, -1),
            airVel: 0,
            airborne: false,
            airTime: 0,
            landing: 0,
            impactProtection: 0,
        };
    }

    static #freshSoul(THREE, profile, styleIdx) {
        return {
            reviveRemaining: 0,
            soulRemaining: 0,
            deathClock: 0,
            deathOrigin: null,
            deathTick: -1,
            emergence: 0,
            emergenceDurationMs: 0,
            emergenceKind: null,
            emergenceDirection: new THREE.Vector3(),
            birthOrigin: new THREE.Vector3(),
            emergenceTarget: new THREE.Vector3(),
            emergenceCorrected: false,
            aiEvadeCast: 0,
            aiWarningCast: 0,
            aiWarningTick: 0,
            preferredRange:
                profile.soulRange *
                (SOUL_AI.rangeTargetMinRatio +
                    ((styleIdx % 3) / 2) *
                        (SOUL_AI.rangeTargetMaxRatio - SOUL_AI.rangeTargetMinRatio)),
            strafeSign: styleIdx % 2 === 0 ? 1 : -1,
            walkTime: styleIdx * 2.399963,
        };
    }

    constructor(
        THREE,
        { isPlayer, isUserSoul, parts, id, participant, specialty, dash, hp, ownerId, styleIdx },
    ) {
        super();
        const profile = participant.profile;
        Object.assign(this, {
            isPlayer,
            isUserSoul,
            root: parts.root,
            rig: parts.rig,
            legL: parts.legL,
            legR: parts.legR,
            armL: parts.armL,
            armR: parts.armR,
            bowPivot: parts.bowPivot,
            bowString: parts.bowString,
            nockedArrow: parts.nockedArrow,
            body: parts.body,
            head: parts.head,
            id,
            participant,
            offline: false,
            specialty,
            dash,
            vel: new THREE.Vector3(),
            hp,
            maxHp: hp,
            shieldHp: isUserSoul ? 0 : profile.shield,
            attackRange: isUserSoul ? profile.soulRange : profile.range,
            moveSpeed: isUserSoul ? profile.soulMove : profile.move,
            attackIntervalMs: Math.max(
                1,
                Math.round(1000 / (isUserSoul ? profile.soulRate : profile.rate)),
            ),
            ownerId: ownerId ?? null,
            ...RaidArcher.#freshActions(THREE, dash),
            ...RaidArcher.#freshSoul(THREE, profile, styleIdx),
        });
    }
    #advanceRollRefill(time) {
        if (this.dashCharges >= this.dash.charges) return;
        this.dashCooldown = time.advance(this.dashCooldown);
        if (!time.done(this.dashCooldown)) return;
        this.dashCharges++;
        this.dashCooldown =
            this.dashCharges < this.dash.charges ? time.start(this.dash.cooldownMs) : 0;
    }

    #stepFallenArcher({ revivePlayer }, simTick) {
        if (!this.isPlayer || this.deathTick === simTick) return;
        this.updateDeathPose();
        if (this.participant.phase !== 'reviving') return;
        this.reviveRemaining = time.advance(this.reviveRemaining);
        if (time.done(this.reviveRemaining)) revivePlayer(this);
    }

    #stepAirborne({ combat, setFlip, spawnDebris }, dir, dt) {
        this.airTime += dt;
        this.airVel -= combat.impact.gravity * dt;
        this.root.position.y += this.airVel * dt;
        this.root.position.addScaledVector(this.vel, dt);
        this.root.position.addScaledVector(dir, dt * 1.7);
        this.vel.multiplyScalar(fixedMath.exp(-1.3 * dt));
        const flip = this.airTime * 7.6;
        setFlip(this, flip);
        this.rig.rotation.z = fixedMath.sin(flip) * 0.23;
        if (this.root.position.y <= 0 && this.airVel < 0) {
            this.root.position.y = 0;
            this.airborne = false;
            this.airVel = 0;
            this.vel.multiplyScalar(0.22);
            this.landing = time.start(combat.impact.recoveryMs);
            setFlip(this, 0);
            this.rig.rotation.z = 0;
            spawnDebris(this.root.position, this.isUserSoul ? 0xc4b5fd : 0x86efac, 4, 3);
        }
    }

    #stepDash({ clamp, setFlip }) {
        const duration = this.dash.durationMs;
        const previous = time.elapsedMs(this.dashRemaining, duration) / duration;
        this.dashRemaining = time.advance(this.dashRemaining);
        const progress = clamp(time.elapsedMs(this.dashRemaining, duration) / duration, 0, 1);
        // Integrate the whole tick, including its last partial slice.
        const distance =
            (DashMotion.distanceAt(progress) - DashMotion.distanceAt(previous)) *
            this.dash.speed *
            (duration / 1000);
        this.root.position.addScaledVector(this.dashDirection, distance);
        this.root.position.y = fixedMath.sin(progress * Math.PI) * this.dash.height;
        setFlip(this, progress * Math.PI * 2);
        if (time.done(this.dashRemaining)) {
            this.root.position.y = 0;
            setFlip(this, 0);
        }
    }

    #stepGrounded({ setFlip }, dir, dt) {
        setFlip(this, 0);
        if (this.rig.rotation.z !== 0) this.rig.rotation.z = 0;
        const moveSpeed = this.moveSpeed * (this.landing > 0 ? 0.3 : 1);
        if (dir.lengthSq() > 0.001) {
            this.root.position.addScaledVector(dir, moveSpeed * dt);
            if (this.recoilAnim <= 0.1) this.root.rotation.y = fixedMath.atan2(dir.x, dir.z);
            this.walkTime += dt * 18 * dir.length();
            this.legL.rotation.x = fixedMath.sin(this.walkTime) * 0.75;
            this.legR.rotation.x = -this.legL.rotation.x;
            this.root.position.y = Math.abs(fixedMath.sin(this.walkTime)) * 0.14;
        } else {
            const f = Math.max(0, 1 - dt * 12);
            if (this.legL.rotation.x) this.legL.rotation.x *= f;
            if (this.legR.rotation.x) this.legR.rotation.x *= f;
            this.root.position.y *= f;
        }
        this.root.position.addScaledVector(this.vel, dt);
        this.vel.multiplyScalar(fixedMath.exp(-10 * dt));
    }

    #finishEmergence({ advanceEmergence }) {
        // Birth animation cannot override a physical hit or the player's dash.
        if (this.emergence && !this.airborne && !this.dashRemaining) advanceEmergence(this);
        else if (this.emergence) {
            this.emergence = 0;
            this.emergenceKind = null;
            this.rig.scale.setScalar(1);
        }
    }

    #finishArcherTick({ dungeon, combat, clamp, updateBow, killArcher }, dt) {
        if (dungeon?.active) dungeon.constrain(this.root.position);
        // Clamp before target checks. No passive HP farming/heal; lives and soul recovery are the progression loop.
        this.root.position.x = clamp(this.root.position.x, -combat.arenaEdge, combat.arenaEdge);
        this.root.position.z = clamp(this.root.position.z, -combat.arenaEdge, combat.arenaEdge);
        const profile = this.participant.profile;
        if (this.isPlayer && (profile.regen > 0 || profile.regenRatio > 0))
            this.hp = Math.min(
                this.maxHp,
                this.hp + (profile.regen + this.maxHp * profile.regenRatio) * dt,
            );
        updateBow(this);
        if (this.isUserSoul) {
            this.soulRemaining = time.advance(this.soulRemaining);
            if (time.done(this.soulRemaining)) {
                this.hp = 0;
                killArcher(this);
            }
        }
    }

    tick(context, dt, simTick) {
        if (this.hp <= 0) {
            this.#stepFallenArcher(context, simTick);
            return;
        }
        const { preview, isSoulEmerging, advanceEmergence, getInputDirection, getBotDirection } =
            context;
        this.impactProtection = time.advance(this.impactProtection);
        this.#advanceRollRefill(time);
        this.dashVisualClock = time.advance(this.dashVisualClock);
        this.landing = time.advance(this.landing);
        this.recoilAnim = Math.max(0, this.recoilAnim - dt * 5.2);
        // All soul birth/recovery paths share the same non-combat materialization flight.
        if (isSoulEmerging(this)) {
            advanceEmergence(this);
            return;
        }
        const dir = this.isPlayer && !preview ? getInputDirection(this) : getBotDirection(this);
        if (dir.lengthSq() > 0.01 && !this.airborne && this.dashRemaining <= 0)
            this.lastMove.copy(dir).normalize();
        if (this.airborne) this.#stepAirborne(context, dir, dt);
        else if (this.dashRemaining > 0) this.#stepDash(context);
        else this.#stepGrounded(context, dir, dt);
        this.#finishEmergence(context);
        this.#finishArcherTick(context, dt);
    }

    markEvaded(cast) {
        this.aiEvadeCast = cast;
    }
    observeWarning(cast, tick) {
        if (this.aiWarningCast !== cast) {
            this.aiWarningCast = cast;
            this.aiWarningTick = tick;
        }
    }
    resetAction() {
        this.reviveRemaining =
            this.deathClock =
            this.dashCooldown =
            this.dashRemaining =
            this.landing =
                0;
        this.dashCharges = this.dash.charges;
        this.dashVisualClock = 0;
        this.shotCharge = this.shotCount = 0;
        this.resonanceStillMs = 0;
        this.recoilAnim = 0;
        this.lastShotScatter = false;
        this.airborne = false;
        this.airVel = this.airTime = 0;
        this.vel.set(0, 0, 0);
        this.rig.scale.setScalar(1);
        this.rig.rotation.z = 0;
        this.setFlip(0);
        this.nockedArrow.visible = true;
        this.emergence = 0;
        this.emergenceKind = null;
        this.aiEvadeCast = this.aiWarningCast = 0;
        this.aiWarningTick = 0;
    }

    setFlip(angle) {
        if (this.rig.rotation.x !== angle) this.rig.rotation.x = angle;
        this.rig.position.y = 0.9 - 0.9 * fixedMath.cos(angle);
        this.rig.position.z = -0.9 * fixedMath.sin(angle);
    }

    spendRoll(timing) {
        this.dashCharges--;
        if (this.dashCooldown <= 0) this.dashCooldown = timing.start(this.dash.cooldownMs);
    }
    consumeSeed() {
        const damage = this.seedDamage;
        this.seedClock = this.seedDamage = 0;
        return damage;
    }
    reformAtWisp(position, hp, resetArcherAction, beginEmergence) {
        this.hp = this.maxHp = hp;
        this.root.position.set(position.x, 0, position.z);
        this.root.visible = true;

        resetArcherAction(this);
        this.impactProtection = 0;
        beginEmergence(this, 'restore');
    }
    #arcSoul(t, pulse, planarDistance, clamp) {
        // Materializing souls neither attack nor enter the boss target/hit set.
        // The visible root follows a continuous arc from the exact source position.
        const ease = 1 - (1 - t) * (1 - t);
        this.root.position.lerpVectors(this.birthOrigin, this.emergenceTarget, ease);
        this.root.position.y = 0;
        const travel = planarDistance(this.birthOrigin, this.emergenceTarget);
        this.root.position.y = pulse * clamp(1.15 + travel * 0.15, 1.15, 2.4);
        this.rig.position.set(0, 0, 0);
        this.rig.rotation.x = -0.55 * pulse;
    }

    #correctLanding({
        raid,
        currentSoulHazard,
        soulLandingClearance,
        chooseSoulLanding,
        planarDistance,
        clamp,
    }) {
        // If the boss changed pattern/position during flight, allow ONE bounded
        // continuation only. Never grant permanent immunity by chasing new warnings.
        const hazard = currentSoulHazard(this.root.position);
        if (
            raid.status === 'playing' &&
            !this.emergenceCorrected &&
            soulLandingClearance(this.root.position, hazard) < 0
        ) {
            this.emergenceCorrected = true;
            const target = chooseSoulLanding(
                this,
                this.root.position,
                this.emergenceDirection,
                SOUL_AI.correctionMaxDistance,
            );
            const distance = planarDistance(this.root.position, target);
            if (
                distance > 0.1 &&
                soulLandingClearance(target, hazard) >
                    soulLandingClearance(this.root.position, hazard) + 0.5
            ) {
                this.birthOrigin.copy(this.root.position);
                this.emergenceTarget.copy(target);
                this.emergenceDurationMs = Math.round(
                    clamp((1000 * distance) / SOUL_AI.emergeSpeed, 150, SOUL_AI.correctionMaxMs),
                );
                this.emergence = time.start(this.emergenceDurationMs);
                return true;
            }
        }
        return false;
    }

    beginEmergence(context, kind, direction = null) {
        const { clampArena, chooseSoulLanding, planarDistance, toward, clamp } = context;
        this.emergenceKind = kind;
        this.emergenceDirection.copy(direction || this.lastMove).normalize();
        this.birthOrigin.copy(this.root.position);
        this.emergenceCorrected = false;
        if (this.isUserSoul) {
            clampArena(this.birthOrigin);
            this.birthOrigin.y = 0;
            this.root.position.copy(this.birthOrigin);
            this.emergenceTarget.copy(chooseSoulLanding(this, this.birthOrigin, direction));
            const travel = planarDistance(this.birthOrigin, this.emergenceTarget);
            this.emergenceDurationMs = Math.round(
                clamp(
                    (1000 * travel) / SOUL_AI.emergeSpeed,
                    SOUL_AI.emergeMinMs,
                    SOUL_AI.emergeMaxMs,
                ),
            );
            const flight = toward(this.birthOrigin, this.emergenceTarget);
            if (flight.lengthSq() > 0.0001) {
                this.emergenceDirection.copy(flight.normalize());
                this.root.rotation.y = fixedMath.atan2(flight.x, flight.z);
            }
        } else {
            this.emergenceDurationMs = DUNGEON.reviveVisualMs;
        }
        this.emergence = time.start(this.emergenceDurationMs);
        this.rig.scale.setScalar(0.32);
        this.rig.position.set(0, 0.1, 0);
        this.rig.rotation.set(0, 0, 0);
    }

    advanceEmergence(context) {
        const { clamp, planarDistance, setFlip } = context;
        if (!this.emergence) return;
        this.emergence = time.advance(this.emergence);
        const t = clamp(
            time.elapsedMs(this.emergence, this.emergenceDurationMs) / this.emergenceDurationMs,
            0,
            1,
        );
        const pulse = fixedMath.sin(Math.PI * t);
        this.rig.scale.setScalar(
            this.isUserSoul && this.emergenceCorrected
                ? 1 + 0.1 * pulse
                : 0.32 + 0.68 * t + 0.2 * pulse,
        );
        if (this.isUserSoul) {
            this.#arcSoul(t, pulse, planarDistance, clamp);
            if (!time.done(this.emergence)) return;
            this.root.position.copy(this.emergenceTarget);
            this.root.position.y = 0;
            if (this.#correctLanding(context)) return;
        } else {
            // Player visual only: existing revive control/hit rules remain unchanged.
            this.rig.position.y = 0.55 * pulse;
            if (!time.done(this.emergence)) return;
        }
        this.rig.scale.setScalar(1);
        this.emergenceKind = null;
        setFlip(this, 0);
        if (this.isUserSoul) {
            this.root.position.y = 0;
            this.impactProtection = 0;
            // Count only active combat time, including after a corrected landing or rescue.
            this.soulRemaining = time.start(this.participant.profile.soulDurationMs);
        }
    }
}

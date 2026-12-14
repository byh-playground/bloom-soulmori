import { createArcherDamage } from './archer-damage.js';
import { createBossCasts } from './boss-casts.js';
import { stepRaidBoss } from './boss-runtime.js';
import { chargeProgress, chargeTouches, twinPoint } from './expedition.js';
import { createVolleyVisuals } from './volley-visuals.js';
import { createGroundWarning } from './ground-warning.js';
import { time } from './rules.js';
import * as THREE from 'three';

// Owns exact boss contacts and warning publication against live actor positions.
function nearestUnit(mountState) {
    let best = null,
        dist = Infinity;
    for (const u of mountState.attacks.livingUnits()) {
        const d = mountState.encounter.planarDistance(
            mountState.encounter.boss.root.position,
            u.root.position,
        );
        if (d < dist) {
            best = u;
            dist = d;
        }
    }
    return { unit: best, dist };
}

function resetArcherAction(mountState, u) {
    u.reviveRemaining = u.deathClock = u.dashCooldown = u.dashRemaining = u.landing = 0;
    u.dashCharges = u.dash.charges;
    u.dashVisualClock = 0;
    u.shotCharge = u.shotCount = 0;
    u.resonanceStillMs = 0;
    u.recoilAnim = 0;
    u.lastShotScatter = false;
    u.airborne = false;
    u.airVel = u.airTime = 0;
    u.vel.set(0, 0, 0);
    u.rig.scale.setScalar(1);
    u.rig.rotation.z = 0;
    mountState.controls.setFlip(u, 0);
    u.nockedArrow.visible = true;
    u.emergence = 0;
    u.emergenceKind = null;
    u.aiEvadeCast = u.aiWarningCast = 0;
    u.aiWarningTick = 0;
}

function hitCharge(mountState, action, p, old, t, second = false) {
    const from = chargeProgress(p, old, second),
        to = chargeProgress(p, t, second);
    if (to <= from) return;
    const start = second ? twinPoint(action.origin) : action.origin;
    const end = second ? twinPoint(action.point) : action.point;
    const source = second
        ? mountState.dungeon.secondBoar()
        : mountState.encounter.boss.root.position;
    for (const u of mountState.attacks.livingUnits()) {
        if (
            action.hitIds.has(u.id) ||
            u.root.position.y > 2.5 ||
            !chargeTouches(u.root.position, start, end, p, from, to)
        )
            continue;
        // Crossing the moving front during a dash consumes this cast for that
        // unit. Its trailing edge must not undo a successful dodge.
        if (
            mountState.attacks.hitUnit(u, p.damage, source, p.knockback, p.lift) ||
            u.dashRemaining > 0
        )
            action.hitIds.add(u.id);
    }
}

function hitBossArea(mountState, action, point, radius, tangent = 0) {
    const p = action.pattern;
    for (const u of mountState.attacks.livingUnits()) {
        if (
            action.hitIds.has(u.id) ||
            mountState.encounter.planarDistance(u.root.position, point) > radius ||
            u.root.position.y > 2.5
        )
            continue;
        if (
            mountState.attacks.hitUnit(
                u,
                p.damage,
                ['SLAM', 'LEAP', 'BOLT'].includes(action.kind)
                    ? point
                    : mountState.encounter.boss.root.position,
                p.knockback,
                p.lift,
                tangent,
            )
        )
            action.hitIds.add(u.id);
    }
}

function sweptWindInterval(mountState, prevYaw, nextYaw) {
    return {
        middle: (prevYaw + nextYaw) * 0.5,
        halfAngle:
            Math.abs(nextYaw - prevYaw) * 0.5 + mountState.foundation.COMBAT.sweepHalfAngleRad,
    };
}

function writeSweepWindVertices(mountState, out, radius, middle, halfAngle, segments) {
    let at = 0;
    for (const side of [-1, 1]) {
        const center = middle + (side * Math.PI) / 2;
        for (let i = 0; i < segments; i++) {
            const a = center - halfAngle + (2 * halfAngle * i) / segments;
            const b = center - halfAngle + (2 * halfAngle * (i + 1)) / segments;
            out[at++] = 0;
            out[at++] = 0;
            out[at++] = 0;
            out[at++] = Math.sin(a) * radius;
            out[at++] = 0;
            out[at++] = Math.cos(a) * radius;
            out[at++] = Math.sin(b) * radius;
            out[at++] = 0;
            out[at++] = Math.cos(b) * radius;
        }
    }
}

function showSweepWind(mountState, action, prevYaw, nextYaw) {
    const { middle, halfAngle } = mountState.attacks.sweptWindInterval(prevYaw, nextYaw);
    mountState.encounter.pendingSweepWind.radius = action.pattern.radius;
    mountState.encounter.pendingSweepWind.middle = middle;
    mountState.encounter.pendingSweepWind.halfAngle = halfAngle;
    mountState.encounter.pendingSweepWind.dirty = true;
    mountState.encounter.sweepWind.position.set(
        mountState.encounter.boss.root.position.x,
        0.12,
        mountState.encounter.boss.root.position.z,
    );
    mountState.encounter.sweepWind.visible = true;
}

function submitSweepWind(mountState) {
    if (!mountState.encounter.sweepWind.visible || !mountState.encounter.pendingSweepWind.dirty)
        return;
    mountState.attacks.writeSweepWindVertices(
        mountState.encounter.windVertices,
        mountState.encounter.pendingSweepWind.radius,
        mountState.encounter.pendingSweepWind.middle,
        mountState.encounter.pendingSweepWind.halfAngle,
        mountState.encounter.WIND_SEGMENTS,
    );
    mountState.encounter.windGeometry.attributes.position.needsUpdate = true;
    mountState.encounter.pendingSweepWind.dirty = false;
}

function hitSweptArms(mountState, action, prevYaw, nextYaw) {
    const p = action.pattern,
        { middle, halfAngle } = mountState.attacks.sweptWindInterval(prevYaw, nextYaw);
    for (const u of mountState.attacks.livingUnits()) {
        if (
            action.hitIds.has(u.id) ||
            u.root.position.y > 2.25 ||
            mountState.encounter.planarDistance(
                u.root.position,
                mountState.encounter.boss.root.position,
            ) > p.radius
        )
            continue;
        const angle = Math.atan2(
            u.root.position.x - mountState.encounter.boss.root.position.x,
            u.root.position.z - mountState.encounter.boss.root.position.z,
        );
        const tolerance = halfAngle;
        if (
            Math.abs(mountState.encounter.wrapAngle(angle - (middle + Math.PI / 2))) > tolerance &&
            Math.abs(mountState.encounter.wrapAngle(angle - (middle - Math.PI / 2))) > tolerance
        )
            continue;
        if (
            mountState.attacks.hitUnit(
                u,
                p.damage,
                mountState.encounter.boss.root.position,
                p.knockback,
                p.lift,
                action.kind === 'SPIN' ? 0.5 : 0.18,
            )
        ) {
            action.hitIds.add(u.id);
        }
    }
}

// A checkpoint only needs locked targets, roll and phase clock. All
// projectiles and countdowns can be reconstructed directly from them.
function drawVolley(mountState, action, t) {
    const shots =
        mountState.encounter.raid.status === 'playing' &&
        action?.kind === 'BOLT' &&
        action.phase !== 'RECOVER'
            ? action.volley
            : mountState.attacks.emptyVolley;
    const active = action?.phase === 'ACTIVE';
    mountState.attacks.drawShots(
        active ? shots : mountState.attacks.emptyVolley,
        t,
        mountState.visual.reducedMotion.matches,
    );
    for (let i = 0; i < Math.max(shots.length, mountState.attacks.landingWarnings.length); i++) {
        const shot = shots[i];
        let marker = mountState.attacks.landingWarnings[i];
        if (!marker) {
            marker = createGroundWarning(
                THREE,
                !mountState.options.preview && !mountState.visual.referenceArt,
            );
            mountState.attacks.landingWarnings.push(marker);
            mountState.visual.scene.add(marker.disk);
        }
        marker.disk.visible = Boolean(shot) && (!active || t < shot.impact);
        if (!marker.disk.visible) continue;
        marker.disk.position.set(shot.point.x, 0.075, shot.point.z);
        marker.disk.scale.setScalar(shot.radius);
        marker.update(
            action,
            action.pattern,
            time.remainingMs(action.clock),
            mountState.visual.reducedMotion.matches,
            shot.impact,
        );
    }
}

function landVolley(mountState, action, previous, t) {
    for (const shot of action.volley) {
        if (previous >= shot.impact || t < shot.impact) continue;
        mountState.attacks.hitBossArea(action, shot.point, shot.radius);
        mountState.visual.spawnBossImpact(shot.point, shot.radius, mountState.attacks.impactColor);
        mountState.visual.spawnDebris(
            shot.point,
            mountState.attacks.impactColor,
            action.volley.length === 1 ? 22 : 9,
            10,
        );
        mountState.visual.triggerShake(0.48 / action.volley.length);
        if (mountState.encounter.raid.status !== 'playing') break;
    }
    if (t >= 1) action.landed = true;
}

function updateBoss(mountState, dt) {
    stepRaidBoss(mountState.attacks.bossRuntime, dt, mountState.population.clock.simTimeMs);
}

export function bindAttacksPorts(mountState) {
    mountState.attacks.nearestUnit = nearestUnit.bind(null, mountState);
    mountState.attacks.resetArcherAction = resetArcherAction.bind(null, mountState);
    mountState.attacks.hitCharge = hitCharge.bind(null, mountState);
    mountState.attacks.hitBossArea = hitBossArea.bind(null, mountState);
    mountState.attacks.sweptWindInterval = sweptWindInterval.bind(null, mountState);
    mountState.attacks.writeSweepWindVertices = writeSweepWindVertices.bind(null, mountState);
    mountState.attacks.showSweepWind = showSweepWind.bind(null, mountState);
    mountState.attacks.submitSweepWind = submitSweepWind.bind(null, mountState);
    mountState.attacks.hitSweptArms = hitSweptArms.bind(null, mountState);
    mountState.attacks.drawVolley = drawVolley.bind(null, mountState);
    mountState.attacks.landVolley = landVolley.bind(null, mountState);
    mountState.attacks.updateBoss = updateBoss.bind(null, mountState);
}

export function bindBossCastAndDamage(mountState) {
    mountState.attacks.livingUnits = () =>
        mountState.population.units.filter(
            (u) => u.hp > 0 && !mountState.population.isSoulEmerging(u),
        );
    ({
        showWarning: mountState.attacks.showWarning,
        nextPattern: mountState.attacks.nextPattern,
        beginBossPattern: mountState.attacks.beginBossPattern,
    } = createBossCasts(
        {
            THREE,
            boss: mountState.encounter.boss,
            toward: mountState.encounter.toward,
            planarDistance: mountState.encounter.planarDistance,
            clamp: mountState.encounter.clamp,
            combat: mountState.foundation.COMBAT,
            charge: mountState.foundation.charge,
            twins: mountState.foundation.twins,
            players: mountState.population.players,
            form: mountState.foundation.form,
            telegraph: mountState.encounter.telegraph,
            wave: mountState.foundation.wave,
            cue: mountState.foundation.cue,
            sweepWind: mountState.encounter.sweepWind,
        },
        {
            id: () => mountState.population.clock.castSequence,
            nextCast: () => ++mountState.population.clock.castSequence,
        },
    ));
    ({ hitUnit: mountState.attacks.hitUnit, killArcher: mountState.attacks.killArcher } =
        createArcherDamage({
            readPlayer: () => mountState.population.player,
            readTick: () => mountState.population.clock.simTick,
            deathFx: mountState.encounter.deathFx,
            units: mountState.population.units,
            soulWisps: mountState.population.soulWisps,
            isRestoring: () => mountState.foundation.restoring,
            isReplaying: () => mountState.foundation.replayingRaid,
            screenEffects: mountState.visual.screenEffects,
            triggerShake: mountState.visual.triggerShake,
            spawnDebris: mountState.visual.spawnDebris,
            cue: mountState.foundation.cue,
            spawnUserSoulAtPlayer: mountState.population.spawnUserSoulAtPlayer,
            removeOwnedUnits: (...args) => mountState.combat.removeOwnedUnits(...args),
            raid: mountState.encounter.raid,
            players: mountState.population.players,
            finishRaid: mountState.outcome.finishRaid,
            spawnSoulBurst: mountState.population.spawnSoulBurst,
            spawnSoulWisp: mountState.population.spawnSoulWisp,
            isSoulEmerging: mountState.population.isSoulEmerging,
            preview: mountState.options.preview,
            boss: mountState.encounter.boss,
            spawnComicText: mountState.visual.spawnComicText,
            tierCombat: mountState.encounter.tierCombat,
            toward: mountState.encounter.toward,
            combat: mountState.foundation.COMBAT,
            flashMesh: mountState.visual.flashMesh,
        }));
}

export function bindBossActionClock(mountState) {
    mountState.attacks.drawShots = createVolleyVisuals(
        THREE,
        mountState.visual.scene,
        mountState.foundation.form,
    );
    mountState.attacks.landingWarnings = [];
    mountState.attacks.emptyVolley = [];
    mountState.attacks.impactColor = {
        bear: 0xffbd35,
        boar: 0xff9c4e,
        toad: 0x43edd5,
        wyvern: 0x72dfff,
        twins: 0xffbd63,
        storm: 0xb9a2ff,
    }[mountState.foundation.form];
    mountState.attacks.bossRuntime = {
        THREE,
        boss: mountState.encounter.boss,
        bossCoreLight: mountState.visual.bossCoreLight,
        combat: mountState.foundation.COMBAT,
        form: mountState.foundation.form,
        clamp: mountState.encounter.clamp,
        telegraph: mountState.encounter.telegraph,
        sweepWind: mountState.encounter.sweepWind,
        preview: mountState.options.preview,
        wave: mountState.foundation.wave,
        charge: mountState.foundation.charge,
        impactColor: mountState.attacks.impactColor,
        cue: mountState.foundation.cue,
        spawnShockwaveRing: mountState.visual.spawnShockwaveRing,
        showWarning: mountState.attacks.showWarning,
        hitCharge: mountState.attacks.hitCharge,
        twins: mountState.foundation.twins,
        spawnDebris: mountState.visual.spawnDebris,
        triggerShake: mountState.visual.triggerShake,
        livingUnits: mountState.attacks.livingUnits,
        planarDistance: mountState.encounter.planarDistance,
        hitUnit: mountState.attacks.hitUnit,
        hitBossArea: mountState.attacks.hitBossArea,
        spawnBossImpact: mountState.visual.spawnBossImpact,
        landVolley: mountState.attacks.landVolley,
        showSweepWind: mountState.attacks.showSweepWind,
        hitSweptArms: mountState.attacks.hitSweptArms,
        beginBossPattern: mountState.attacks.beginBossPattern,
        nearestUnit: mountState.attacks.nearestUnit,
        spawnComicText: mountState.visual.spawnComicText,
        players: mountState.population.players,
        nextPattern: mountState.attacks.nextPattern,
        castCount: () => mountState.population.clock.castSequence,
        toward: mountState.encounter.toward,
    };
}

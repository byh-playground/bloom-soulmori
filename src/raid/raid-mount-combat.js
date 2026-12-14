import { createWorldCheckpoint } from './raid-world-checkpoint.js';
import { createRaidCombatStep, createDungeonTraversal } from './raid-tick.js';
import { createRaidRoster } from './raid-roster.js';
import { createArrowFlight } from './arrow-flight.js';
import { resetRaidComicText } from '../ui/raid-comic-text.js';
import { createArcherSteering } from './archer-steering.js';
import { DUNGEON, RUNTIME, time, DT } from './rules.js';
import * as THREE from 'three';
import { ROLLBACK_BLEND_MS } from './raid-mount-shared.js';

// Owns step ordering, world checkpoint integration and offline commands.
function updateDeathPose(mountState, u) {
    if (!u.deathOrigin || !u.root.visible) return;
    u.deathClock = time.advance(u.deathClock);
    if (time.done(u.deathClock)) u.root.visible = false;
}

function revivePlayer(mountState, u) {
    const rescued = u.participant.phase === 'eliminated';
    if (mountState.encounter.raid.status !== 'playing' || u.hp > 0 || !u.participant.revive())
        return;
    if (rescued) u.root.position.copy(u.deathOrigin);
    else u.root.position.set(0, 0, 14.5);
    u.hp = u.maxHp;
    u.shieldHp = u.participant.profile.shield;
    u.root.visible = true;
    u.deathOrigin = null;
    mountState.attacks.resetArcherAction(u);
    u.impactProtection = time.start(950);
    mountState.population.beginEmergence(u, 'revive');
    if (!rescued) mountState.population.restoreOwnedSouls(u);
    else {
        mountState.encounter.deathFx.rescue(u, mountState.population.clock.simTick);
        mountState.foundation.cue('soulRevive');
        if (u !== mountState.population.player)
            mountState.visual.spawnComicText(u.root.position, '동료 복귀!', '#ffdb88', '17px');
    }
    mountState.visual.spawnShockwaveRing(u.root.position, 3.1, 0xfde047);
    mountState.visual.spawnDebris(u.root.position, 0xfde047, 14, 6);
    if (u === mountState.population.player)
        mountState.visual.spawnComicText(
            u.root.position.clone().add(new THREE.Vector3(0, 3.8, 0)),
            rescued ? '구조 완료 · 부활 ' + DUNGEON.maxRevives + '회' : '본체 복귀!',
            '#fde047',
            '16px',
        );
}

function updateBow(mountState, u) {
    if (u.airborne || u.dashRemaining > 0 || mountState.population.isSoulEmerging(u)) return;
    const target = mountState.weapons.findBowTarget(u);
    if (!target) {
        u.shotCharge = Math.min(u.shotCharge, time.start(Math.round(u.attackIntervalMs * 0.4)));
        u.bowString.position.z = -0.28;
        u.nockedArrow.position.z = 0.15;
        u.nockedArrow.visible = true;
        return;
    }
    u.shotCharge = time.charge(u.shotCharge, u.attackIntervalMs);
    const drawProgress = mountState.encounter.clamp(
        u.shotCharge / time.start(u.attackIntervalMs),
        0,
        1,
    );
    const pull = u.recoilAnim > 0 ? -0.15 * u.recoilAnim : drawProgress * 0.28;
    u.bowString.position.z = -0.28 - pull;
    u.nockedArrow.position.z = 0.15 - pull;
    u.nockedArrow.visible = u.recoilAnim < 0.25;
    u.armR.position.z = 0.1 - pull * 0.9;
    u.bowPivot.position.z = 0.52 - u.recoilAnim * 0.16;
    if (time.charged(u.shotCharge, u.attackIntervalMs)) {
        u.shotCharge = time.spend(u.shotCharge, u.attackIntervalMs);
        mountState.weapons.fireBowVolley(u, target);
    }
}

function actionProgress(mountState, action) {
    if (!action) return 0;
    const pattern = action.pattern;
    const duration =
        action.phase === 'WINDUP'
            ? pattern.windupMs
            : action.phase === 'ACTIVE'
              ? pattern.activeMs
              : pattern.recoveryMs;
    return mountState.encounter.clamp(time.elapsedMs(action.clock, duration) / duration, 0, 1);
}

function recordMotion(mountState) {
    const a = mountState.encounter.boss.action;
    const shot = mountState.encounter.twin && a?.volley?.[1];
    mountState.encounter.motion.record({
        tick: mountState.population.clock.simTick,
        seconds: mountState.population.clock.simTimeMs / 1000,
        id: a?.id ?? 0,
        kind: a?.kind,
        phase: a?.phase ?? 'IDLE',
        t: mountState.combat.actionProgress(a),
        pattern: a?.pattern,
        windupMs: a?.pattern.windupMs,
        activeMs: a?.pattern.activeMs,
        recoveryMs: a?.pattern.recoveryMs,
        volley: a?.volley,
        stride: mountState.encounter.boss.leftLeg.rotation.x / 0.32,
        down: mountState.encounter.boss.state === 'DOWN',
        dead: mountState.encounter.boss.hp <= 0,
        phase2: mountState.encounter.boss.phase2,
        armor:
            mountState.encounter.boss.armorChunks.filter((c) => c.visible).length /
            mountState.encounter.boss.armorChunks.length,
        position: mountState.encounter.boss.root.position.clone(),
        yaw: mountState.encounter.boss.root.rotation.y,
        twin: mountState.encounter.twin && mountState.dungeon.secondBoar(),
        twinYaw: shot
            ? Math.atan2(shot.point.x - shot.start.x, shot.point.z - shot.start.z)
            : mountState.encounter.boss.root.rotation.y + Math.PI / 2,
    });
}

function advanceRaidTick(mountState, commands) {
    mountState.combat.simulateRaidTick(commands);
    mountState.combat.recordMotion();
}

function advanceSimulation(mountState, input = mountState.controls.neutralInput) {
    const movement = Uint8Array.of(input[0], input[1], 0);
    const commands = [{ playerId: mountState.population.localPlayerId, payload: movement }];
    if (input[2]) {
        const dash = Uint8Array.of(128, 128, input[2]);
        commands.push({ playerId: mountState.population.localPlayerId, payload: dash });
    }
    mountState.combat.advanceRaidTick(commands);
    if (!mountState.options.onlineConfig) {
        mountState.dungeon.stageLoot(mountState.population.clock.simTick);
        mountState.dungeon.publishLoot(mountState.population.clock.simTick + 1);
    }
}

function updatePresentation(mountState, dt) {
    if (mountState.foundation.replayingRaid) return;
    for (const cl of mountState.visual.clouds) {
        cl.angle += cl.speed * dt;
        cl.mesh.position.x = Math.cos(cl.angle) * cl.radius;
        cl.mesh.position.z = Math.sin(cl.angle) * cl.radius;
        cl.mesh.position.y =
            cl.baseY + Math.sin(mountState.population.clock.simTimeMs * 0.001 + cl.angle) * 0.45;
    }
    mountState.markers.playerRing.position.set(
        mountState.population.player.root.position.x,
        mountState.dungeon.dungeon?.active ? 0.29 : 0.085,
        mountState.population.player.root.position.z,
    );
    mountState.markers.playerRing.visible =
        mountState.population.player.id >= 0 && mountState.population.player.hp > 0;
    mountState.visual.screenEffects.decayHurt(dt);

    const followDeath =
        mountState.population.player.deathOrigin &&
        !mountState.visual.reducedMotion.matches &&
        time.tickToMs(
            mountState.population.clock.simTick - mountState.population.player.deathTick,
        ) < 1100;
    const followed = followDeath ? null : mountState.controls.spectatorTarget()?.target;
    const focus = (followed ?? mountState.population.player).root.position;
    const weight = followed ? 0.78 : 0.45;
    const focal = new THREE.Vector3(focus.x * weight, 1.5, focus.z * weight);
    const targetCam = focal.clone().add(mountState.visual.camOffset);
    mountState.visual.camera.position.lerp(targetCam, Math.min(1, 7 * dt));
    mountState.visual.camera.lookAt(
        mountState.visual.camera.position.clone().sub(mountState.visual.camOffset),
    );
    mountState.visual.screenEffects.applyShake(dt);
}

function resetRaidEffects(mountState, continueBossHits) {
    mountState.visual.hitEffects.clearGround();
    mountState.dungeon.stuckArrows.clear();
    mountState.visual.hitEffects.clearDebris();
    mountState.visual.hitEffects.clearFlashes();
    mountState.visual.screenEffects.clear();
    resetRaidComicText(continueBossHits, ROLLBACK_BLEND_MS);
}

function advanceTerminalPresentation(mountState) {
    if (!mountState.encounter.raid.resultClock) return;
    mountState.encounter.raid.resultClock = time.advance(mountState.encounter.raid.resultClock);
    if (mountState.encounter.raid.status === 'cleared') mountState.attacks.updateBoss(DT);
    mountState.visual.advanceEffects(DT);
    mountState.combat.updatePresentation(DT);
    if (time.done(mountState.encounter.raid.resultClock)) mountState.outcome.showRaidResult();
}

export function bindCombatPorts(mountState) {
    mountState.combat.updateDeathPose = updateDeathPose.bind(null, mountState);
    mountState.combat.revivePlayer = revivePlayer.bind(null, mountState);
    mountState.combat.updateBow = updateBow.bind(null, mountState);
    mountState.combat.actionProgress = actionProgress.bind(null, mountState);
    mountState.combat.recordMotion = recordMotion.bind(null, mountState);
    mountState.combat.advanceRaidTick = advanceRaidTick.bind(null, mountState);
    mountState.combat.advanceSimulation = advanceSimulation.bind(null, mountState);
    mountState.combat.updatePresentation = updatePresentation.bind(null, mountState);
    mountState.combat.resetRaidEffects = resetRaidEffects.bind(null, mountState);
    mountState.combat.advanceTerminalPresentation = advanceTerminalPresentation.bind(
        null,
        mountState,
    );
}

export function bindArcherTick(mountState) {
    mountState.combat.getBotDirection = createArcherSteering(THREE, {
        boss: mountState.encounter.boss,
        dungeon: mountState.dungeon.dungeon,
        units: mountState.population.units,
        isSoulEmerging: mountState.population.isSoulEmerging,
        currentSoulHazard: mountState.population.currentSoulHazard,
        startDash: mountState.controls.startDash,
        clampArena: mountState.population.clampArena,
        nearestBody: mountState.dungeon.nearestBody,
        planarDistance: mountState.encounter.planarDistance,
        clamp: mountState.encounter.clamp,
        combat: mountState.foundation.COMBAT,
        preview: mountState.options.preview,
        launchSeed: mountState.options.launchSeed,
        readTick: () => mountState.population.clock.simTick,
    });
    mountState.combat.archerTick = {
        combat: mountState.foundation.COMBAT,
        preview: mountState.options.preview,
        dungeon: mountState.dungeon.dungeon,
        clamp: mountState.encounter.clamp,
        updateDeathPose: mountState.combat.updateDeathPose,
        revivePlayer: mountState.combat.revivePlayer,
        isSoulEmerging: mountState.population.isSoulEmerging,
        advanceEmergence: mountState.population.advanceEmergence,
        getInputDirection: mountState.controls.getInputDirection,
        getBotDirection: mountState.combat.getBotDirection,
        setFlip: mountState.controls.setFlip,
        spawnDebris: mountState.visual.spawnDebris,
        updateBow: mountState.combat.updateBow,
        killArcher: mountState.attacks.killArcher,
    };
    mountState.combat.archerCrowd = {
        units: mountState.population.units,
        dungeon: mountState.dungeon.dungeon,
        boss: mountState.encounter.boss,
        combat: mountState.foundation.COMBAT,
        clamp: mountState.encounter.clamp,
        isSoulEmerging: mountState.population.isSoulEmerging,
        livingUnits: mountState.attacks.livingUnits,
        nearestBody: mountState.dungeon.nearestBody,
    };
    mountState.combat.mainSoulRevival = {
        players: mountState.population.players,
        planarDistance: mountState.encounter.planarDistance,
        revivePlayer: mountState.combat.revivePlayer,
    };
}

export function bindCheckpoint(mountState) {
    ({
        clearEntity: mountState.combat.clearEntity,
        removeOwnedUnits: mountState.combat.removeOwnedUnits,
        applyMembership: mountState.combat.applyMembership,
    } = createRaidRoster({
        THREE,
        actors: mountState.visual.actors,
        units: mountState.population.units,
        arrows: mountState.visual.arrows,
        releaseArrow: mountState.weapons.releaseArrow,
        soulWisps: mountState.population.soulWisps,
        removeWisp: mountState.population.removeWisp,
        players: mountState.population.players,
        raid: mountState.encounter.raid,
        finishRaid: mountState.outcome.finishRaid,
        dungeon: mountState.dungeon.dungeon,
        clock: mountState.population.clock,
        joinPlayer: mountState.population.joinPlayer,
        readLocalId: () => mountState.population.localPlayerId,
        setLocalBody: mountState.population.setLocalBody,
        replacePlayer: (body) => {
            mountState.population.player = body;
        },
        placeholder: mountState.population.placeholder,
        isRestoring: () => mountState.foundation.restoring,
    }));
    ({
        makeCheckpoint: mountState.combat.makeCheckpoint,
        loadCheckpoint: mountState.combat.loadCheckpoint,
    } = createWorldCheckpoint({
        THREE,
        clock: mountState.population.clock,
        campaignRng: mountState.foundation.campaignRng,
        dungeon: mountState.dungeon.dungeon,
        fieldLoot: mountState.dungeon.fieldLoot,
        raid: mountState.encounter.raid,
        boss: mountState.encounter.boss,
        players: mountState.population.players,
        units: mountState.population.units,
        arrows: mountState.visual.arrows,
        soulWisps: mountState.population.soulWisps,
        limitTicks: mountState.encounter.limitTicks,
        lootTicks: mountState.encounter.lootTicks,
        setRestoring: (value) => {
            mountState.foundation.restoring = value;
        },
        recordMotion: mountState.combat.recordMotion,
        telegraph: mountState.encounter.telegraph,
        sweepWind: mountState.encounter.sweepWind,
        currentSoulHazard: mountState.population.currentSoulHazard,
        showWarning: mountState.attacks.showWarning,
        updateRaidHud: mountState.controls.updateRaidHud,
        readPlayer: () => mountState.population.player,
        readLocalId: () => mountState.population.localPlayerId,
        createArcher: mountState.population.createArcher,
        setLocalBody: mountState.population.setLocalBody,
        replacePlayer: (body) => {
            mountState.population.player = body;
        },
        placeholder: mountState.population.placeholder,
        clearEntity: mountState.combat.clearEntity,
        syncDungeonBoss: mountState.dungeon.syncDungeonBoss,
        combat: mountState.foundation.COMBAT,
        form: mountState.foundation.form,
        spawnArrowProjectile: mountState.weapons.spawnArrowProjectile,
        releaseArrow: mountState.weapons.releaseArrow,
        spawnSoulWisp: mountState.population.spawnSoulWisp,
        removeWisp: mountState.population.removeWisp,
    }));
}

export function bindRaidCombatTick(mountState) {
    mountState.combat.advanceArrows = createArrowFlight(THREE, {
        arrows: mountState.visual.arrows,
        readPlayer: () => mountState.population.player,
        cue: mountState.foundation.cue,
        arrowProgress: mountState.weapons.arrowProgress,
        isReplaying: () => mountState.foundation.replayingRaid,
        resolveArrowImpact: mountState.weapons.resolveArrowImpact,
        releaseArrow: mountState.weapons.releaseArrow,
        raid: mountState.encounter.raid,
        stuckArrows: mountState.dungeon.stuckArrows,
    });
    mountState.combat.advanceDungeonDoor = createDungeonTraversal(THREE, {
        dungeon: mountState.dungeon.dungeon,
        players: mountState.population.players,
        fieldLoot: mountState.dungeon.fieldLoot,
        arrows: mountState.visual.arrows,
        releaseArrow: mountState.weapons.releaseArrow,
        isReplaying: () => mountState.foundation.replayingRaid,
        resetRaidEffects: mountState.combat.resetRaidEffects,
        units: mountState.population.units,
        setFlip: mountState.controls.setFlip,
        soulWisps: mountState.population.soulWisps,
        syncDungeonBoss: mountState.dungeon.syncDungeonBoss,
        spawnComicText: mountState.visual.spawnComicText,
        boss: mountState.encounter.boss,
    });
    mountState.combat.simulateRaidTick = createRaidCombatStep({
        raid: mountState.encounter.raid,
        onlineConfig: mountState.options.onlineConfig,
        advanceTerminalPresentation: mountState.combat.advanceTerminalPresentation,
        clock: mountState.population.clock,
        players: mountState.population.players,
        startDash: mountState.controls.startDash,
        getInputDirection: mountState.controls.getInputDirection,
        fireResonance: mountState.weapons.fireResonance,
        dungeon: mountState.dungeon.dungeon,
        units: mountState.population.units,
        hitUnit: mountState.attacks.hitUnit,
        burstDungeonSeed: mountState.weapons.burstDungeonSeed,
        updateBoss: mountState.attacks.updateBoss,
        archerTick: mountState.combat.archerTick,
        archerCrowd: mountState.combat.archerCrowd,
        advanceArrows: mountState.combat.advanceArrows,
        advanceSeeds: mountState.weapons.advanceSeeds,
        fieldLoot: mountState.dungeon.fieldLoot,
        finishRaid: mountState.outcome.finishRaid,
        advanceDungeonDoor: mountState.combat.advanceDungeonDoor,
        limitTicks: mountState.encounter.limitTicks,
        mainSoulRevival: mountState.combat.mainSoulRevival,
        advanceSoulRemnants: mountState.population.advanceSoulRemnants,
        isReplaying: () => mountState.foundation.replayingRaid,
        advanceEffects: mountState.visual.advanceEffects,
        updatePresentation: mountState.combat.updatePresentation,
        updateRaidHud: mountState.controls.updateRaidHud,
    });
    // Single fixed-tick entry point, same input packet for PC and mobile.
    // This is a local session, NOT a deterministic multiplayer replica yet.
    mountState.combat.localSession = {
        inputSize: RUNTIME.inputSize,
        profile: { tickRate: RUNTIME.tickRate, maxCatchupSteps: RUNTIME.maxCatchupSteps },
        closed: false,
        resimulating: false,
        pace: 1,
        tick: 0,
        poll() {},
        releaseInput: mountState.controls.resetInputs,
        advance(input) {
            const packet =
                input?.length === RUNTIME.inputSize ? input : mountState.controls.neutralInput;
            const edge = mountState.controls.commands.takeEdge(packet);
            mountState.combat.advanceSimulation(Uint8Array.of(packet[0], packet[1], edge));
            return { status: 'advanced', tick: ++this.tick };
        },
    };
}

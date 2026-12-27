import { createWorldCheckpoint } from './raid-world-checkpoint.js';
import { DungeonTraversal } from './simulation/raid-tick.js';
import { RaidCombatStep } from './raid-combat-step.js';
import { createRaidRoster } from './raid-roster.js';
import { createArrowFlight } from './simulation/arrow-flight.js';
import { RaidArcherSteering } from './simulation/archer-steering.js';
import * as THREE from '../vendor/three/three.module.js';
import {
    createArcherRevive,
    createBowTick,
    createBossMotionCapture,
    createRaidCommandRunner,
    createLocalRaidDriver,
    updateDeathPose,
} from './raid-combat-actions.js';
import {
    createRaidPresentationStep,
    createRaidEffectReset,
    createRaidResultAnimation,
} from './raid-combat-presentation.js';

function setupCombatActions({
    encounter,
    attacks,
    population,
    foundation,
    visual,
    weapons,
    dungeon,
    combat,
}) {
    combat.updateDeathPose = updateDeathPose;
    combat.revivePlayer = createArcherRevive({
        raid: encounter.raid,
        resetArcherAction: attacks.resetArcherAction,
        beginEmergence: population.beginEmergence,
        restoreOwnedSouls: population.restoreOwnedSouls,
        deathFx: encounter.deathFx,
        clock: population.clock,
        cue: foundation.cue,
        readPlayer: () => population.player,
        spawnComicText: visual.spawnComicText,
        spawnShockwaveRing: visual.spawnShockwaveRing,
        spawnDebris: visual.spawnDebris,
    });
    combat.updateBow = createBowTick({
        isSoulEmerging: population.isSoulEmerging,
        findBowTarget: weapons.findBowTarget,
        clamp: encounter.clamp,
        fireBowVolley: weapons.fireBowVolley,
    });
    Object.assign(
        combat,
        createBossMotionCapture({
            boss: encounter.boss,
            twin: encounter.twin,
            motion: encounter.motion,
            clock: population.clock,
            clamp: encounter.clamp,
            secondBoar: dungeon.secondBoar,
        }),
    );
}

function setupCombatView({
    combat,
    foundation,
    population,
    visual,
    markers,
    dungeon,
    encounter,
    controls,
    attacks,
    outcome,
}) {
    combat.updatePresentation = createRaidPresentationStep({
        isReplaying: () => foundation.replayingRaid,
        readPlayer: () => population.player,
        isDungeonActive: () => dungeon.dungeon?.active,
        clouds: visual.clouds,
        clock: population.clock,
        playerRing: markers.playerRing,
        screenEffects: visual.screenEffects,
        reducedMotion: visual.reducedMotion,
        spectatorTarget: controls.spectatorTarget,
        camOffset: visual.camOffset,
        camera: visual.camera,
    });
    combat.resetRaidEffects = createRaidEffectReset({
        hitEffects: visual.hitEffects,
        stuckArrows: dungeon.stuckArrows,
        screenEffects: visual.screenEffects,
    });
    combat.advanceTerminalPresentation = createRaidResultAnimation({
        raid: encounter.raid,
        updateBoss: attacks.updateBoss,
        advanceEffects: visual.advanceEffects,
        updatePresentation: combat.updatePresentation,
        showRaidResult: outcome.showRaidResult,
    });
}

export function bindArcherTick({
    attacks,
    combat,
    controls,
    dungeon,
    encounter,
    foundation,
    options,
    population,
    visual,
    weapons,
}) {
    setupCombatActions({
        encounter,
        attacks,
        population,
        foundation,
        visual,
        weapons,
        dungeon,
        combat,
    });
    const steering = new RaidArcherSteering(THREE, {
        boss: encounter.boss,
        dungeon: dungeon.dungeon,
        units: population.units,
        isSoulEmerging: population.isSoulEmerging,
        currentSoulHazard: population.currentSoulHazard,
        startDash: controls.archers.startDash.bind(controls.archers),
        clampArena: population.clampArena,
        nearestBody: dungeon.nearestBody,
        planarDistance: encounter.planarDistance,
        clamp: encounter.clamp,
        combat: foundation.COMBAT,
        preview: options.preview,
        launchSeed: options.launchSeed,
        readTick: () => population.clock.simTick,
    });
    combat.getBotDirection = steering.direction.bind(steering);
    combat.archerTick = {
        combat: foundation.COMBAT,
        preview: options.preview,
        dungeon: dungeon.dungeon,
        clamp: encounter.clamp,
        updateDeathPose: combat.updateDeathPose,
        revivePlayer: combat.revivePlayer,
        isSoulEmerging: population.isSoulEmerging,
        advanceEmergence: population.advanceEmergence,
        getInputDirection: controls.archers.getInputDirection.bind(controls.archers),
        getBotDirection: combat.getBotDirection,
        setFlip: controls.setFlip,
        spawnDebris: visual.spawnDebris,
        updateBow: combat.updateBow,
        killArcher: attacks.killArcher,
    };
    combat.archerCrowd = {
        units: population.units,
        dungeon: dungeon.dungeon,
        boss: encounter.boss,
        combat: foundation.COMBAT,
        clamp: encounter.clamp,
        isSoulEmerging: population.isSoulEmerging,
        livingUnits: attacks.livingUnits,
        nearestBody: dungeon.nearestBody,
    };
    combat.mainSoulRevival = {
        players: population.players,
        planarDistance: encounter.planarDistance,
        revivePlayer: combat.revivePlayer,
    };
}

export function bindCheckpoint({
    attacks,
    combat,
    controls,
    dungeon,
    encounter,
    foundation,
    outcome,
    population,
    visual,
    weapons,
}) {
    ({
        clearEntity: combat.clearEntity,
        removeOwnedUnits: combat.removeOwnedUnits,
        applyMembership: combat.applyMembership,
    } = createRaidRoster({
        replayProfile: combat.replayProfile,
        THREE,
        actors: visual.actors,
        units: population.units,
        arrows: visual.arrows,
        releaseArrow: weapons.releaseArrow,
        soulWisps: population.soulWisps,
        removeWisp: population.removeWisp,
        players: population.players,
        raid: encounter.raid,
        finishRaid: outcome.finishRaid,
        dungeon: dungeon.dungeon,
        clock: population.clock,
        joinPlayer: population.joinPlayer,
        readLocalId: () => population.localPlayerId,
        setLocalBody: population.setLocalBody,
        replacePlayer: population.replacePlayer,
        placeholder: population.placeholder,
        isRestoring: () => foundation.restoring,
    }));
    ({ makeCheckpoint: combat.makeCheckpoint, loadCheckpoint: combat.loadCheckpoint } =
        createWorldCheckpoint({
            THREE,
            clock: population.clock,
            campaignRng: foundation.campaignRng,
            dungeon: dungeon.dungeon,
            fieldLoot: dungeon.fieldLoot,
            raid: encounter.raid,
            boss: encounter.boss,
            players: population.players,
            units: population.units,
            arrows: visual.arrows,
            soulWisps: population.soulWisps,
            limitTicks: encounter.limitTicks,
            lootTicks: encounter.lootTicks,
            setRestoring: (value) => {
                foundation.restoring = value;
            },
            recordMotion: combat.recordMotion,
            telegraph: encounter.telegraph,
            sweepWind: encounter.sweepWind,
            currentSoulHazard: population.currentSoulHazard,
            showWarning: attacks.showWarning,
            updateRaidHud: controls.updateRaidHud,
            readPlayer: () => population.player,
            readLocalId: () => population.localPlayerId,
            createArcher: population.archers.createArcher.bind(population.archers),
            setLocalBody: population.setLocalBody,
            replacePlayer: population.replacePlayer,
            placeholder: population.placeholder,
            clearEntity: combat.clearEntity,
            syncDungeonBoss: dungeon.syncDungeonBoss,
            combat: foundation.COMBAT,
            form: foundation.form,
            spawnArrowProjectile: weapons.spawnArrowProjectile,
            releaseArrow: weapons.releaseArrow,
            spawnSoulWisp: population.spawnSoulWisp,
            removeWisp: population.removeWisp,
        }));
}

function wireWorldFlightAndTraversal({
    combat,
    controls,
    dungeon,
    encounter,
    foundation,
    population,
    visual,
    weapons,
}) {
    combat.advanceArrows = createArrowFlight(THREE, {
        arrows: visual.arrows,
        readPlayer: () => population.player,
        cue: foundation.cue,
        arrowProgress: weapons.arrowProgress,
        isReplaying: () => foundation.replayingRaid,
        resolveArrowImpact: weapons.resolveArrowImpact,
        releaseArrow: weapons.releaseArrow,
        raid: encounter.raid,
        stuckArrows: dungeon.stuckArrows,
    });
    const traversal = new DungeonTraversal(THREE, {
        dungeon: dungeon.dungeon,
        players: population.players,
        fieldLoot: dungeon.fieldLoot,
        arrows: visual.arrows,
        releaseArrow: weapons.releaseArrow,
        isReplaying: () => foundation.replayingRaid,
        resetRaidEffects: combat.resetRaidEffects,
        units: population.units,
        soulWisps: population.soulWisps,
        syncDungeonBoss: dungeon.syncDungeonBoss,
        spawnComicText: visual.spawnComicText,
        boss: encounter.boss,
    });
    combat.advanceDungeonDoor = () => traversal.advance();
}

export function bindRaidCombatTick({
    attacks,
    combat,
    controls,
    dungeon,
    encounter,
    foundation,
    markers,
    options,
    outcome,
    population,
    visual,
    weapons,
}) {
    setupCombatView({
        combat,
        foundation,
        population,
        visual,
        markers,
        dungeon,
        encounter,
        controls,
        attacks,
        outcome,
    });
    bindRaidAuthorityTick({
        attacks,
        combat,
        controls,
        dungeon,
        encounter,
        foundation,
        options,
        outcome,
        population,
        visual,
        weapons,
    });
}

export function bindRaidAuthorityTick({
    attacks,
    combat,
    controls,
    dungeon,
    encounter,
    foundation,
    options,
    outcome,
    population,
    visual,
    weapons,
}) {
    wireWorldFlightAndTraversal({
        combat,
        controls,
        dungeon,
        encounter,
        foundation,
        population,
        visual,
        weapons,
    });
    const combatStep = new RaidCombatStep({
        raid: encounter.raid,
        onlineConfig: options.onlineConfig,
        advanceTerminalPresentation: combat.advanceTerminalPresentation,
        clock: population.clock,
        players: population.players,
        startDash: controls.archers.startDash.bind(controls.archers),
        getInputDirection: controls.archers.getInputDirection.bind(controls.archers),
        fireResonance: weapons.fireResonance,
        dungeon: dungeon.dungeon,
        units: population.units,
        hitUnit: attacks.hitUnit,
        burstDungeonSeed: weapons.burstDungeonSeed,
        hitDungeonTrap: weapons.hitDungeonTrap,
        updateBoss: attacks.updateBoss,
        archerTick: combat.archerTick,
        archerCrowd: combat.archerCrowd,
        advanceArrows: combat.advanceArrows,
        advanceSeeds: weapons.advanceSeeds,
        fieldLoot: dungeon.fieldLoot,
        finishRaid: outcome.finishRaid,
        advanceDungeonDoor: combat.advanceDungeonDoor,
        limitTicks: encounter.limitTicks,
        mainSoulRevival: combat.mainSoulRevival,
        advanceSoulRemnants: population.advanceSoulRemnants,
        isReplaying: () => foundation.replayingRaid,
        advanceEffects: visual.advanceEffects,
        updatePresentation: combat.updatePresentation,
        updateRaidHud: controls.updateRaidHud,
    });
    combat.simulateRaidTick = combatStep.advance.bind(combatStep);
    setupRaidCommandInput({
        combat,
        controls,
        population,
        dungeon,
        options,
        foundation,
        encounter,
        visual,
    });
}

// Single fixed-tick entry point, same input packet for PC and mobile.
function setupRaidCommandInput({
    combat,
    controls,
    population,
    dungeon,
    options,
    foundation,
    encounter,
    visual,
}) {
    const record =
        !options.onlineConfig &&
        options.usage?.solo(options, {
            clock: population.clock,
            encounter,
            units: population.units,
            dungeon,
            arrows: visual.arrows,
            wisps: population.soulWisps,
            rng: foundation.campaignRng,
        });
    Object.assign(
        combat,
        createRaidCommandRunner({
            record,
            simulateRaidTick: combat.simulateRaidTick,
            recordMotion: combat.recordMotion,
            neutralInput: controls.neutralInput,
            readLocalId: () => population.localPlayerId,
            online: Boolean(options.onlineConfig),
            stageLoot: dungeon.lootHistory.stageLoot.bind(dungeon.lootHistory),
            publishLoot: dungeon.lootHistory.publishLoot.bind(dungeon.lootHistory),
            clock: population.clock,
        }),
    );
    if (!controls.commands) return;
    combat.localSession = createLocalRaidDriver({
        resetInputs: controls.resetInputs,
        neutralInput: controls.neutralInput,
        takeEdge: (packet) => controls.commands.takeEdge(packet),
        advanceSimulation: combat.advanceSimulation,
    });
}

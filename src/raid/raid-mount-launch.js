import { startRaidView } from './raid-launch.js';
import { warmRaidGraphics } from './raid-graphics-warmup.js';
import * as THREE from 'three';

// Owns the final graphics readiness gate and starts the chosen raid mode.
async function prepareRaidGraphics(mountState) {
    await warmRaidGraphics(THREE, {
        loading: mountState.foundation.loading,
        renderer: mountState.visual.renderer,
        referenceArt: mountState.visual.referenceArt,
        units: mountState.population.units,
        createArcher: mountState.population.createArcher,
        get player() {
            return mountState.population.player;
        },
        archerPresentation: mountState.visual.archerPresentation,
        camera: mountState.visual.camera,
        scene: mountState.visual.scene,
        artPost: mountState.visual.artPost,
        get artPostEnabled() {
            return mountState.visual.artControls.enabled;
        },
        resonanceVfx: mountState.visual.resonanceVfx,
        combat: mountState.foundation.COMBAT,
        form: mountState.foundation.form,
        drawVolley: mountState.attacks.drawVolley,
        effects: mountState.visual.effects,
        debrisBatch: mountState.visual.debrisBatch,
        actorFrame: mountState.presentation.actorFrame,
        online: Boolean(mountState.options.onlineConfig),
        clearEntity: mountState.combat.clearEntity,
        debug: mountState.presentation.debug,
    });
}

export function bindLaunchPorts(mountState) {
    mountState.launch.prepareRaidGraphics = prepareRaidGraphics.bind(null, mountState);
}

export async function launchMountedRaid(mountState) {
    await startRaidView(THREE, {
        resizeView: mountState.controls.resizeView,
        updateRaidHud: mountState.controls.updateRaidHud,
        boss: mountState.encounter.boss,
        recordMotion: mountState.combat.recordMotion,
        referenceArt: mountState.visual.referenceArt,
        bossCoreLight: mountState.visual.bossCoreLight,
        playerRing: mountState.markers.playerRing,
        artMode: mountState.visual.artMode,
        scene: mountState.visual.scene,
        artLandscape: mountState.visual.artLandscape,
        player: mountState.population.player,
        readPlayer: () => mountState.population.player,
        artView: mountState.visual.artView,
        camera: mountState.visual.camera,
        sunLight: mountState.visual.sunLight,
        fillLight: mountState.visual.fillLight,
        loading: mountState.foundation.loading,
        prepareRaidGraphics: mountState.launch.prepareRaidGraphics,
        stats: mountState.presentation.stats,
        artPost: mountState.visual.artPost,
        artControls: mountState.visual.artControls,
        debug: mountState.presentation.debug,
        debugStats: mountState.presentation.debugStats,
        dungeon: mountState.dungeon.dungeon,
        onlineConfig: mountState.options.onlineConfig,
        enableEmotes: mountState.population.enableEmotes,
        startOnline: mountState.network.startOnline,
        manualTest: mountState.presentation.manualTest,
        loop: mountState.presentation.loop,
        preview: mountState.options.preview,
        routeTo: mountState.options.routeTo,
        clock: mountState.population.clock,
        raid: mountState.encounter.raid,
        fieldLoot: mountState.dungeon.fieldLoot,
        units: mountState.population.units,
        players: mountState.population.players,
        renderFlyingArrows: mountState.presentation.renderFlyingArrows,
        raidWorldPresentation: mountState.presentation.raidWorldPresentation,
        makeCheckpoint: mountState.combat.makeCheckpoint,
        loadCheckpoint: mountState.combat.loadCheckpoint,
        joinPlayer: mountState.population.joinPlayer,
        launchProfile: mountState.options.launchProfile,
        hitUnit: mountState.attacks.hitUnit,
        advanceRaidTick: mountState.combat.advanceRaidTick,
        advanceSimulation: mountState.combat.advanceSimulation,
    });
}

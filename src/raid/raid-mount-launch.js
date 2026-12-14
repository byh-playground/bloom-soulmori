import { warmRaidGraphics } from './raid-graphics-warmup.js';
import * as THREE from 'three';

// Composition only: map assembled raid dependencies to the graphics contract.
function raidGraphicsInputs({
    attacks,
    combat,
    foundation,
    options,
    population,
    presentation,
    visual,
}) {
    return {
        loading: foundation.loading,
        renderer: visual.renderer,
        referenceArt: visual.referenceArt,
        units: population.units,
        createArcher: population.createArcher,
        get player() {
            return population.player;
        },
        archerPresentation: visual.archerPresentation,
        camera: visual.camera,
        scene: visual.scene,
        bossCoreLight: visual.bossCoreLight,
        artPost: visual.artPost,
        get artPostEnabled() {
            return visual.artControls.enabled;
        },
        resonanceVfx: visual.resonanceVfx,
        combat: foundation.COMBAT,
        form: foundation.form,
        drawVolley: attacks.drawVolley,
        effects: visual.effects,
        debrisBatch: visual.debrisBatch,
        actorFrame: presentation.actorFrame,
        online: Boolean(options.onlineConfig),
        clearEntity: combat.clearEntity,
        debug: presentation.debug,
    };
}

export function raidLaunchInputs(
    {
        attacks,
        combat,
        controls,
        dungeon,
        encounter,
        foundation,
        markers,
        options,
        population,
        presentation,
        visual,
    },
    startOnline,
) {
    return {
        resizeView: controls.resizeView,
        updateRaidHud: controls.updateRaidHud,
        boss: encounter.boss,
        recordMotion: combat.recordMotion,
        referenceArt: visual.referenceArt,
        bossCoreLight: visual.bossCoreLight,
        playerRing: markers.playerRing,
        artMode: visual.artMode,
        scene: visual.scene,
        artLandscape: visual.artLandscape,
        player: population.player,
        readPlayer: () => population.player,
        artView: visual.artView,
        camera: visual.camera,
        sunLight: visual.sunLight,
        fillLight: visual.fillLight,
        loading: foundation.loading,
        prepareRaidGraphics: () =>
            warmRaidGraphics(
                THREE,
                raidGraphicsInputs({
                    attacks,
                    combat,
                    foundation,
                    options,
                    population,
                    presentation,
                    visual,
                }),
            ),
        prepareRaidAudio: () => {
            // Allocate the audio graph under the loading overlay. The browser
            // can still suspend playback until an actual user gesture.
            void foundation.audio?.unlock();
        },
        stats: presentation.stats,
        artPost: visual.artPost,
        artControls: visual.artControls,
        debug: presentation.debug,
        debugStats: presentation.debugStats,
        dungeon: dungeon.dungeon,
        onlineConfig: options.onlineConfig,
        enableEmotes: population.enableEmotes,
        startOnline,
        manualTest: presentation.manualTest,
        loop: presentation.loop,
        preview: options.preview,
        routeTo: options.routeTo,
        clock: population.clock,
        raid: encounter.raid,
        fieldLoot: dungeon.fieldLoot,
        units: population.units,
        players: population.players,
        renderFlyingArrows: presentation.renderFlyingArrows,
        raidWorldPresentation: presentation.raidWorldPresentation,
        makeCheckpoint: combat.makeCheckpoint,
        loadCheckpoint: combat.loadCheckpoint,
        joinPlayer: population.joinPlayer,
        launchProfile: options.launchProfile,
        hitUnit: attacks.hitUnit,
        advanceRaidTick: combat.advanceRaidTick,
        advanceSimulation: combat.advanceSimulation,
    };
}

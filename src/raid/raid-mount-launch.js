import { RaidGraphicsWarmup } from './raid-graphics-warmup.js';
import * as THREE from 'three';

// Composition only: map assembled raid dependencies to the graphics contract.
export class RaidLaunchInputs {
    static graphics({
        attacks,
        combat,
        dungeon,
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
            createArcher: population.archers.createArcher.bind(population.archers),
            get player() {
                return population.player;
            },
            archerPresentation: visual.archerPresentation,
            camera: visual.camera,
            scene: visual.scene,
            bossCoreLight: visual.bossCoreLight,
            dungeonRun: Boolean(dungeon.dungeon),
            artPost: visual.artPost,
            get artPostEnabled() {
                return visual.artControls.enabled;
            },
            preload: foundation.preload,
            combat: foundation.COMBAT,
            form: foundation.form,
            drawVolley: attacks.drawVolley,
            debrisBatch: visual.debrisBatch,
            actorFrame: presentation.actorFrame,
            online: Boolean(options.onlineConfig),
            clearEntity: combat.clearEntity,
            debug: presentation.debug,
        };
    }

    static from(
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
                RaidGraphicsWarmup.warmRaidGraphics(
                    THREE,
                    RaidLaunchInputs.graphics({
                        attacks,
                        combat,
                        dungeon,
                        foundation,
                        options,
                        population,
                        presentation,
                        visual,
                    }),
                ),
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
}

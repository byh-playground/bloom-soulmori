import { RaidWorldPresentation } from './raid-world-presentation.js';
import { DashRollPose, DashRollTrail } from './dash-roll.js';
import { PixelMotion } from './actor-pixel-layer.js';
import { DT } from './simulation/rules.js';
import { RaidArrowPainter, RaidFramePainter } from './raid-frame-painter.js';
import { createRaidOfflineLoop } from './raid-offline-loop.js';
import * as THREE from 'three';
import { RenderStats } from '../vendor/gamekit/three-kit.js';

export class RaidPresentationMount {
    prepareFrameResources({ population, visual }) {
        const presentation = this;

        presentation.stats = new RenderStats(visual.renderer);
        presentation.debugStats = document.getElementById('debug-stats');
        presentation.debug = visual.paramsArt.get('debug') === '1';
        presentation.manualTest =
            presentation.debug &&
            visual.paramsArt.get('manual') === '1' &&
            ['localhost', '127.0.0.1'].includes(location.hostname);
        presentation.debugStats.hidden = !presentation.debug;
        presentation.resonanceDraws = new Map();
        // Dungeon enemies share the archers’ depth-aware atlas, not a second overlay.
        presentation.actorFrame = {
            units: visual.actors.units,
            archer: visual.archerPresentation,
            localRoot: null,
            time: 0,
            tickMs: DT * 1000,
        };
        presentation.presentedCamera = visual.actorPixels ? visual.camera.clone() : null;
        presentation.easeCamera = visual.actorPixels
            ? new PixelMotion(THREE, presentation.actorFrame.tickMs, 3)
            : null;
        presentation.dashRoll = new DashRollPose();
        presentation.dashTrail = visual.reducedMotion.matches
            ? null
            : new DashRollTrail(THREE, visual.scene, visual.boxGeo);
        presentation.correctedFlash = 0;
        presentation.volleyNumberClock = () =>
            presentation.manualTest ? population.clock.simTimeMs : performance.now();
    }
    worldSceneResources({ visual, encounter, options, population }) {
        const presentation = this;

        return {
            THREE,
            actors: visual.actors,
            actorFrame: presentation.actorFrame,
            boss: encounter.boss,
            motion: encounter.motion,
            onlineConfig: options.onlineConfig,
            chestMain: encounter.chestMain,
            flashing: visual.flashing,
            twin: encounter.twin,
            creature: encounter.creature,
            giant: encounter.giant,
            debug: presentation.debug,
            resonanceDraws: presentation.resonanceDraws,
            isSoulEmerging: population.isSoulEmerging,
            archerPresentation: visual.archerPresentation,
            artLandscape: visual.artLandscape,
            artPost: visual.artPost,
            scene: visual.scene,
        };
    }
    bindWorldPresenter({
        attacks,
        combat,
        controls,
        dungeon,
        encounter,
        foundation,
        markers,
        options,
        population,
        visual,
    }) {
        const presentation = this;

        presentation.raidWorldPresentation = new RaidWorldPresentation({
            ...this.worldSceneResources({ visual, presentation, encounter, options, population }),
            spectatorTarget: controls.spectatorTarget,
            pointToPlayer: markers.pointToPlayer,
            drawLootIcons: dungeon.drawLootIcons,
            fieldLoot: dungeon.fieldLoot,
            raid: encounter.raid,
            preview: options.preview,
            referenceArt: visual.referenceArt,
            soulOwners: markers.soulOwners,
            soulWisps: population.soulWisps,
            drawSoulTimers: markers.drawSoulTimers,
            units: population.units,
            drawMainSouls: markers.drawMainSouls,
            players: population.players,
            deathFx: encounter.deathFx,
            drawLootMarkers: dungeon.drawLootMarkers,
            reducedMotion: visual.reducedMotion,
            volleyNumbers: visual.volleyNumbers,
            actionProgress: combat.actionProgress,
            drawEncounter: dungeon.drawEncounter,
            drawVolley: attacks.drawVolley,
            warning: encounter.warning,
            charge: foundation.charge,
            telegraph: encounter.telegraph,
            scatterEvery: foundation.COMBAT.scatterEvery,
            playerRing: markers.playerRing,
            renderBackups: encounter.renderBackups,
            dashRoll: presentation.dashRoll,
            dashTrail: presentation.dashTrail,
            finale: encounter.finale,
            volleyNumberClock: presentation.volleyNumberClock,
            get player() {
                return population.player;
            },
            get simTick() {
                return population.clock.simTick;
            },
            get finaleStarted() {
                return encounter.finaleClock.started;
            },
            get hurtFlash() {
                return visual.screenEffects.hurtFlash;
            },
            get correctedFlash() {
                return presentation.correctedFlash;
            },
            get artPostEnabled() {
                return visual.artControls.enabled;
            },
            get emotes() {
                return foundation.emoteLifecycle?.current;
            },
        });
        if (presentation.debug)
            window.__soulmoriMotion = () => presentation.raidWorldPresentation.lastMotion;
    }
    createLocalRaidLoop({
        visual,
        weapons,
        encounter,
        population,
        options,
        dungeon,
        combat,
        controls,
        foundation,
    }) {
        const presentation = this;

        const arrows = new RaidArrowPainter({
            resonanceDraws: presentation.resonanceDraws,
            reducedMotion: visual.reducedMotion,
            resonanceVfx: visual.resonanceVfx,
            arrowPresentation: weapons.arrowPresentation,
            finaleClock: encounter.finaleClock,
            arrows: visual.arrows,
            arrowProgress: weapons.projectiles.arrowProgress,
            readPlayer: () => population.player,
        });
        presentation.renderFlyingArrows = arrows.renderFlyingArrows.bind(arrows);
        const painter = new RaidFramePainter({
            boss: encounter.boss,
            guidedPreview: options.guidedPreview,
            clock: population.clock,
            actorFrame: presentation.actorFrame,
            readPlayer: () => population.player,
            camera: visual.camera,
            presentedCamera: presentation.presentedCamera,
            isArtEnabled: () => visual.artControls.enabled,
            easeCamera: presentation.easeCamera,
            renderFlyingArrows: presentation.renderFlyingArrows,
            stats: presentation.stats,
            world: presentation.raidWorldPresentation,
            preview: options.preview,
            debug: presentation.debug,
            debugStats: presentation.debugStats,
            bossPresentation: visual.bossPresentation,
            units: population.units,
            arrows: visual.arrows,
            artLandscape: visual.artLandscape,
            artPost: visual.artPost,
            registry: visual.actors.registry,
            bossRoot: encounter.boss.root,
        });
        presentation.renderRaid = painter.renderRaid.bind(painter);
        presentation.renderActorFrame = painter.renderActorFrame.bind(painter);
        presentation.loop = createRaidOfflineLoop({
            stepMs: presentation.actorFrame.tickMs,
            online: Boolean(options.onlineConfig),
            dungeon: dungeon.dungeon,
            session: combat.localSession,
            sampleInput: controls.sampleInput,
            resetInputs: controls.resetInputs,
            loading: foundation.loading,
            finaleClock: encounter.finaleClock,
            actors: visual.actors,
            renderRaid: presentation.renderRaid,
            renderActorFrame: presentation.renderActorFrame,
        });
    }
}

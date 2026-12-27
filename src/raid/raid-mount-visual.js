import { createRaidHitEffects, createRaidScreenEffects } from './raid-hit-effects.js';
import { RaidComicText } from '../ui/raid-comic-text.js';
import { createRaidStage } from './raid-stage.js';
import { RaidSceneResources } from './raid-scene-resources.js';
import * as THREE from 'three';
import { createVolleyNumbers } from './volley-numbers.js';
import { createResonanceVfx } from './resonance-vfx.js';
import { BOSS_FLASH_INTENSITY } from './raid-mount-shared.js';

// Creates graphics resources and visual-only feedback before the world is populated.

export function prepareRaidVisuals({ foundation, options, visual }) {
    // Keep the archer and boss readable inside the shrine's small demonstration.
    visual.zoomLevel = options.guidedPreview ? 14 : 22;
    visual.stage = createRaidStage(THREE, visual.zoomLevel, options.appMode, options.preview);
    ({
        scene: visual.scene,
        paramsArt: visual.paramsArt,
        artMode: visual.artMode,
        referenceArt: visual.referenceArt,
        artView: visual.artView,
        camera: visual.camera,
        camOffset: visual.camOffset,
        renderer: visual.renderer,
        sunLight: visual.sunLight,
        fillLight: visual.fillLight,
        bossCoreLight: visual.bossCoreLight,
        artLandscape: visual.artLandscape,
        artPost: visual.artPost,
        artControls: visual.artControls,
    } = visual.stage);
    ({
        boxGeo: visual.boxGeo,
        effects: visual.effects,
        bossPresentation: visual.bossPresentation,
        actorPixels: visual.actorPixels,
        archerPresentation: visual.archerPresentation,
        actors: visual.actors,
        makeBox: visual.makeBox,
    } = RaidSceneResources.createRaidSceneResources(
        THREE,
        visual.stage,
        options.activeRun,
        foundation.preload,
    ));
    visual.clouds = [];
    visual.hitEffects = createRaidHitEffects(THREE, {
        scene: visual.scene,
        boxGeo: visual.boxGeo,
        effects: visual.effects,
        cue: foundation.cue,
        isReplaying: () => foundation.replayingRaid,
        flashIntensity: BOSS_FLASH_INTENSITY,
    });
    ({
        debrisBatch: visual.debrisBatch,
        spawnDebris: visual.spawnDebris,
        spawnShockwaveRing: visual.spawnShockwaveRing,
        spawnBossImpact: visual.spawnBossImpact,
        flashMesh: visual.flashMesh,
        flashing: visual.flashing,
        advance: visual.advanceEffects,
    } = visual.hitEffects);
    visual.resonanceVfx = createResonanceVfx(THREE, visual.scene, foundation.preload);
    visual.volleyNumbers = createVolleyNumbers(THREE);
}

export function prepareRaidFeedback({ encounter, foundation, presentation, visual }) {
    visual.arrows = [];
    visual.reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    visual.screenEffects = createRaidScreenEffects(
        visual.camera,
        () => foundation.replayingRaid,
        () => visual.reducedMotion.matches,
    );
    ({ triggerShake: visual.triggerShake } = visual.screenEffects);
    const comic = new RaidComicText({
        camera: visual.camera,
        isReplaying: () => foundation.replayingRaid,
        volleyNumbers: visual.volleyNumbers,
        volleyNumberClock: () => presentation.volleyNumberClock(),
        clamp: (value, low, high) => encounter.clamp(value, low, high),
    });
    visual.spawnComicText = comic.spawnComicText.bind(comic);
}

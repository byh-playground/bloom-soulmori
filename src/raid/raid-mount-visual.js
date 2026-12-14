import { createRaidHitEffects, createRaidScreenEffects } from './raid-hit-effects.js';
import { createRaidComicText } from '../ui/raid-comic-text.js';
import { createRaidStage } from './raid-stage.js';
import { createRaidSceneResources } from './raid-scene-resources.js';
import * as THREE from 'three';
import { createVolleyNumbers } from './volley-numbers.js';
import { createResonanceVfx } from './resonance-vfx.js';
import { BOSS_FLASH_INTENSITY } from './raid-mount-shared.js';

// Creates graphics resources and visual-only feedback before the world is populated.

export function prepareRaidVisuals(mountState) {
    mountState.visual.zoomLevel = 22;
    mountState.visual.stage = createRaidStage(
        THREE,
        mountState.visual.zoomLevel,
        mountState.options.appMode,
        mountState.options.preview,
    );
    ({
        scene: mountState.visual.scene,
        paramsArt: mountState.visual.paramsArt,
        artMode: mountState.visual.artMode,
        referenceArt: mountState.visual.referenceArt,
        artView: mountState.visual.artView,
        camera: mountState.visual.camera,
        camOffset: mountState.visual.camOffset,
        renderer: mountState.visual.renderer,
        sunLight: mountState.visual.sunLight,
        fillLight: mountState.visual.fillLight,
        bossCoreLight: mountState.visual.bossCoreLight,
        artLandscape: mountState.visual.artLandscape,
        artPost: mountState.visual.artPost,
        artControls: mountState.visual.artControls,
    } = mountState.visual.stage);
    ({
        boxGeo: mountState.visual.boxGeo,
        effects: mountState.visual.effects,
        bossPresentation: mountState.visual.bossPresentation,
        actorPixels: mountState.visual.actorPixels,
        archerPresentation: mountState.visual.archerPresentation,
        actors: mountState.visual.actors,
        makeBox: mountState.visual.makeBox,
    } = createRaidSceneResources(THREE, mountState.visual.stage, mountState.options.activeRun));
    mountState.visual.clouds = [];
    mountState.visual.hitEffects = createRaidHitEffects(THREE, {
        scene: mountState.visual.scene,
        boxGeo: mountState.visual.boxGeo,
        effects: mountState.visual.effects,
        cue: mountState.foundation.cue,
        isReplaying: () => mountState.foundation.replayingRaid,
        flashIntensity: BOSS_FLASH_INTENSITY,
    });
    ({
        debrisBatch: mountState.visual.debrisBatch,
        spawnDebris: mountState.visual.spawnDebris,
        spawnShockwaveRing: mountState.visual.spawnShockwaveRing,
        spawnBossImpact: mountState.visual.spawnBossImpact,
        flashMesh: mountState.visual.flashMesh,
        flashing: mountState.visual.flashing,
        advance: mountState.visual.advanceEffects,
    } = mountState.visual.hitEffects);
    mountState.visual.resonanceVfx = createResonanceVfx(THREE, mountState.visual.scene);
    mountState.visual.volleyNumbers = createVolleyNumbers(THREE);
}

export function prepareRaidFeedback(mountState) {
    mountState.visual.arrows = [];
    mountState.visual.reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    mountState.visual.screenEffects = createRaidScreenEffects(
        mountState.visual.camera,
        () => mountState.foundation.replayingRaid,
        () => mountState.visual.reducedMotion.matches,
    );
    ({ triggerShake: mountState.visual.triggerShake } = mountState.visual.screenEffects);
    mountState.visual.spawnComicText = createRaidComicText({
        camera: mountState.visual.camera,
        isReplaying: () => mountState.foundation.replayingRaid,
        volleyNumbers: mountState.visual.volleyNumbers,
        volleyNumberClock: () => mountState.presentation.volleyNumberClock(),
        clamp: (value, low, high) => mountState.encounter.clamp(value, low, high),
    });
}

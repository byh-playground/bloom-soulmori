import { RaidHitEffects, RaidScreenEffects } from './raid-hit-effects.js';
import { RaidComicText } from '../ui/raid-comic-text.js';
import { createRaidStage } from './raid-stage.js';
import { RaidSceneResources } from './raid-scene-resources.js';
import * as THREE from 'three';
import { VolleyNumbers } from './volley-numbers.js';
import { ResonanceVfx } from './resonance-vfx.js';
import { BOSS_FLASH_INTENSITY } from './raid-mount-shared.js';

// Creates graphics resources and visual-only feedback before the world is populated.

export class RaidVisualMount {
    prepareRaidVisuals({ foundation, options }) {
        const visual = this;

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
        visual.hitEffects = new RaidHitEffects(THREE, {
            scene: visual.scene,
            boxGeo: visual.boxGeo,
            effects: visual.effects,
            cue: foundation.cue,
            isReplaying: () => foundation.replayingRaid,
            flashIntensity: BOSS_FLASH_INTENSITY,
        });
        visual.debrisBatch = visual.hitEffects.debrisBatch;
        visual.flashing = visual.hitEffects.flashing;
        visual.spawnDebris = visual.hitEffects.spawnDebris.bind(visual.hitEffects);
        visual.spawnShockwaveRing = visual.hitEffects.spawnShockwaveRing.bind(visual.hitEffects);
        visual.spawnBossImpact = visual.hitEffects.spawnBossImpact.bind(visual.hitEffects);
        visual.flashMesh = visual.hitEffects.flashMesh.bind(visual.hitEffects);
        visual.advanceEffects = visual.hitEffects.advance.bind(visual.hitEffects);

        visual.resonanceVfx = new ResonanceVfx(THREE, visual.scene, foundation.preload);
        visual.volleyNumbers = new VolleyNumbers(THREE);
    }
    prepareRaidFeedback({ encounter, foundation, presentation }) {
        const visual = this;

        visual.arrows = [];
        visual.reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
        visual.screenEffects = new RaidScreenEffects(
            visual.camera,
            () => foundation.replayingRaid,
            () => visual.reducedMotion.matches,
        );
        visual.triggerShake = visual.screenEffects.triggerShake.bind(visual.screenEffects);
        const comic = new RaidComicText({
            camera: visual.camera,
            isReplaying: () => foundation.replayingRaid,
            volleyNumbers: visual.volleyNumbers,
            volleyNumberClock: () => presentation.volleyNumberClock(),
            clamp: (value, low, high) => encounter.clamp(value, low, high),
        });
        visual.spawnComicText = comic.spawnComicText.bind(comic);
    }
}

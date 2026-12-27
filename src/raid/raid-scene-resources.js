import { RaidEffectBatch } from './effect-presentation.js';
import { RaidBossBatch } from './boss-presentation.js';
import { ArcherPresentation } from './archer-presentation.js';
import { RaidViewActors } from './actors.js';
import { RAID_NETWORK_SETTINGS } from './network-settings.js';
import { DUNGEON } from './simulation/rules.js';
import { MAX_DUNGEON_MOBS } from '../dungeon/simulation/route.js';

class StageBoxes {
    #THREE;
    #artLandscape;
    #boxGeo;
    constructor(THREE, artLandscape, boxGeo) {
        this.#THREE = THREE;
        this.#artLandscape = artLandscape;
        this.#boxGeo = boxGeo;
    }
    inferPack(color, opts = {}) {
        if (opts.pack) return opts.pack;
        if (opts.emissive) return 'emissive';
        const c = new this.#THREE.Color(color),
            hsl = { h: 0, s: 0, l: 0 };
        c.getHSL(hsl);
        if (hsl.s < 0.12 && hsl.l > 0.45) return 'stone';
        if (hsl.s < 0.18 && hsl.l < 0.4) return 'stone';
        if (hsl.h > 0.07 && hsl.h < 0.16 && hsl.s > 0.35) return 'trim';
        if (hsl.h > 0.05 && hsl.h < 0.11 && hsl.l < 0.55) return 'wood';
        if (hsl.h > 0.52 && hsl.h < 0.64) return 'cloth';
        if (hsl.h > 0.05 && hsl.h < 0.13 && hsl.s < 0.45 && hsl.l > 0.65) return 'skin';
        return 'generic';
    }
    makeBox(w, h, d, color, opts = {}) {
        const mat = this.#artLandscape.createMaterial(this.inferPack(color, opts), {
            color,
            roughness: opts.roughness ?? 0.77,
            metalness: opts.metalness ?? 0.08,
            emissive: opts.emissive ?? 0x000000,
            emissiveIntensity: opts.emissiveIntensity ?? 0,
            transparent: opts.transparent ?? false,
            opacity: opts.opacity ?? 1,
            aoMapIntensity: opts.aoMapIntensity ?? 0.84,
        });
        const THREE = this.#THREE,
            boxGeo = this.#boxGeo;
        const m = new THREE.Mesh(boxGeo, mat);
        m.scale.set(w, h, d);
        m.castShadow = opts.castShadow ?? !opts.transparent;
        m.receiveShadow = opts.receiveShadow ?? true;
        return m;
    }
}

export class RaidSceneResources {
    static disposeGroup(group) {
        for (const child of group.children) RaidSceneResources.disposeGroup(child);
        group.material?.dispose();
    }
    static #buildIslandCliff(THREE, scene, referenceArt, makeBox) {
        // Landscape is built above. The original physics arena remains [-19.8,19.8]^2 at y=0.
        // Keep the original island's closed underside, now styled as a rocky shelf below the new surroundings.
        if (!referenceArt) {
            const cliff = new THREE.Group();
            for (const [w, h, y, col] of [
                [66, 2, -2.8, 0x555d58],
                [57, 3, -5.2, 0x49534c],
                [46, 3, -8, 0x3b443e],
                [33, 3.5, -11, 0x323c36],
            ]) {
                const layer = makeBox(w, h, w, col, { castShadow: false, receiveShadow: true });
                layer.position.y = y;
                cliff.add(layer);
            }
            scene.add(cliff);
        }
    }

    static createRaidSceneResources(THREE, stage, activeRun, preload) {
        const boxGeo = new THREE.BoxGeometry(1, 1, 1);
        return new RaidSceneResources(THREE, stage, activeRun, preload, boxGeo);
    }
    constructor(
        THREE,
        { renderer, scene, artLandscape, artPost, paramsArt, referenceArt },
        activeRun,
        preload,
        boxGeo,
    ) {
        const boxes = new StageBoxes(THREE, artLandscape, boxGeo);
        const makeBox = boxes.makeBox.bind(boxes),
            inferPack = boxes.inferPack.bind(boxes);
        const effects = new RaidEffectBatch(
            THREE,
            renderer,
            scene,
            makeBox,
            preload,
            !referenceArt,
        ).registerWarmup();
        const bossPresentation = new RaidBossBatch(THREE, {
            scene,
            geometry: boxGeo,
            createMaterial: artLandscape.createMaterial,
            inferPack,
        });
        const maxArchers =
            RAID_NETWORK_SETTINGS.capacity * (DUNGEON.maxRevives + 2) +
            (activeRun ? MAX_DUNGEON_MOBS : 0);
        const actorPixels =
            paramsArt.get('debug') === '1' && paramsArt.get('actorpixel') === '0'
                ? null
                : artPost.configureActors(
                      maxArchers,
                      paramsArt.get('debug') === '1' && paramsArt.get('actordensity') === '1'
                          ? 1
                          : 2,
                      activeRun?.mode === 'online' ? 32 : activeRun ? 8 : 4,
                  );
        if (actorPixels)
            scene.traverse((object) => {
                if (object.isLight) object.layers.enable(actorPixels.layer);
            });
        const archerPresentation = new ArcherPresentation(THREE, {
            scene,
            geometry: boxGeo,
            maxArchers,
            pixelLayer: actorPixels,
            inferPack,
            createMaterial: artLandscape.createMaterial,
        });
        const actors = new RaidViewActors(archerPresentation);
        RaidSceneResources.#buildIslandCliff(THREE, scene, referenceArt, makeBox);
        this.boxGeo = boxGeo;
        this.effects = effects;
        this.bossPresentation = bossPresentation;
        this.actorPixels = actorPixels;
        this.archerPresentation = archerPresentation;
        this.actors = actors;
        this.makeBox = makeBox;
    }
}

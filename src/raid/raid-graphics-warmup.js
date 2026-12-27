import { waitForGpu } from '../vendor/gamekit/three-kit.js';
import { CastVariation } from './simulation/pattern-variants.js';
import { VolleyPattern } from './simulation/volley.js';
import { time } from './simulation/rules.js';

export class RaidGraphicsWarmup {
    static sampleRaidArchers({ referenceArt, units, createArcher, player }) {
        return referenceArt
            ? units
            : [
                  createArcher({
                      isPlayer: true,
                      id: -2,
                      x: 0,
                      z: 0,
                      participant: player.participant,
                  }),
                  createArcher({
                      isUserSoul: true,
                      id: -3,
                      x: 1,
                      z: 0,
                      participant: player.participant,
                  }),
              ];
    }

    static compileWorldModes({
        scene,
        camera,
        artPost,
        artPostEnabled,
        bossCoreLight,
        dungeonRun,
    }) {
        artPost.warmUpWorld(scene, camera, artPostEnabled);
        if (!dungeonRun) return;
        // Generic warmUp makes hidden objects visible and can re-enable the boss
        // light even when the actual dungeon pass has no point light.
        const mask = bossCoreLight.layers.mask;
        bossCoreLight.layers.disableAll();
        try {
            artPost.warmUpWorld(scene, camera, artPostEnabled);
        } finally {
            bossCoreLight.layers.mask = mask;
        }
    }

    static warmWorldEffects(THREE, options, drawAtlas) {
        const { referenceArt, combat, form, drawVolley } = options;
        const world = () => {
            RaidGraphicsWarmup.compileWorldModes(options);
            // Keep the effect templates in the scene through the real render passes.
            // GameKit warmUp temporarily enables hidden lights; a dungeon normally
            // has no boss point light and uses a different shader variant.
            drawAtlas();
        };
        if (referenceArt) {
            return world();
        }
        // Create the stage's actual projectile buffers and landing disks
        // without allocating a cast ID, taking a roll or advancing time.
        const pattern = CastVariation.resolvePattern(combat.bossPatterns.BOLT, 0.5);
        const volley = VolleyPattern.createVolley(
            form,
            {
                pattern,
                origin: new THREE.Vector3(),
                point: new THREE.Vector3(0, 0, 8),
                yaw: 0,
            },
            combat.arenaEdge,
        );
        drawVolley(
            {
                kind: 'BOLT',
                phase: 'ACTIVE',
                pattern,
                volley,
                clock: time.start(pattern.activeMs),
            },
            0.1,
        );
        try {
            return world();
        } finally {
            drawVolley(null, 0);
        }
    }

    static warmAtlas(
        samples,
        {
            renderer,
            referenceArt,
            archerPresentation,
            camera,
            artPost,
            scene,
            player,
            artPostEnabled,
            actorFrame,
            bossCoreLight,
            dungeonRun,
            online,
            units,
            clearEntity,
        },
    ) {
        const draw = (roster) => {
            renderer.info.reset();
            if (referenceArt) archerPresentation.render(roster, camera);
            artPost.render(
                scene,
                camera,
                player.root.position,
                referenceArt,
                artPostEnabled,
                referenceArt ? undefined : { ...actorFrame, units: roster },
            );
        };
        if (referenceArt) draw(samples);
        else {
            const roster = actorFrame.units;
            draw(roster);
            // Dungeon rooms and the final boss use different point-light counts.
            // Warm both color/atlas shader variants before the room can change.
            if (dungeonRun) {
                const original = bossCoreLight.visible;
                bossCoreLight.visible = !original;
                try {
                    draw(roster);
                } finally {
                    bossCoreLight.visible = original;
                }
            }
            // Replacing the atlas occupants also exercises dirty-tile clearing.
            draw(online ? [samples[1]] : units);
            if (online) draw(actorFrame.units);
            archerPresentation.render(actorFrame.units, camera);
            for (const sample of samples) clearEntity(sample);
        }
    }

    static async warmRaidGraphics(THREE, options) {
        const { loading, renderer, camera, archerPresentation, debrisBatch, debug, preload } =
            options;
        loading.textContent = '전장과 전투 효과를 준비하는 중…';
        // Yield a paint for the loader and HUD before synchronous driver work.
        if (!document.hidden)
            await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
        const canvas = renderer.domElement;
        canvas.style.visibility = 'hidden';
        try {
            const samples = RaidGraphicsWarmup.sampleRaidArchers(options);
            archerPresentation.render(samples, camera);
            await preload.prepare(() => {
                RaidGraphicsWarmup.warmWorldEffects(THREE, options, () => {
                    debrisBatch.count = 0;
                    RaidGraphicsWarmup.warmAtlas(samples, options);
                });
                return RaidGraphicsWarmup.finishGpuWarmup(renderer, debug);
            });
        } finally {
            debrisBatch.count = 0;
            canvas.style.visibility = '';
        }
    }

    static async finishGpuWarmup(renderer, debug) {
        const ready = await waitForGpu(renderer, { timeoutMs: 5000 });
        if (debug && !ready) console.warn('GPU 완료 신호를 확인하지 못했습니다.');
        if (renderer.getContext().isContextLost()) throw Error('그래픽 장치 연결이 끊어졌어요.');
    }
}

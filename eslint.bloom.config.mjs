import { readFileSync } from 'node:fs';
import { bloomLint } from './tools/vendor/bloom-lint/preset.mjs';

export default bloomLint({
    files: ['src/**/*.js', 'server/**/*.js'],
    browser: ['src/**/*.js'],
    presentation: {
        files: [
            'src/{raid,dungeon}/**/*.js',
            'src/ui/{loot-*,raid-*,online-raid-*,main-souls,soul-*}.js',
        ],
        legacy: JSON.parse(readFileSync(new URL('./preload-legacy.json', import.meta.url), 'utf8')),
    },
    preload: {
        files: ['src/{raid,dungeon}/**/*.js'],
        allow: {
            'src/raid/raid-mount-encounter.js': { loadBossCreature: ['import()'] },
            'src/raid/diorama-post.js': {
                createPostTargets: ['WebGLRenderTarget', 'DepthTexture'],
            },
            'src/raid/actor-pixel-layer.js': {
                createAtlasTarget: ['WebGLRenderTarget', 'DepthTexture'],
            },
            'src/raid/diorama-render.js': { makeGrainTexture: ['DataTexture'] },
            'src/raid/diorama-materials.js': { makeCanvasTexture: ['CanvasTexture'] },
        },
    },
    simulation: {
        roots: ['src/raid/simulation', 'src/dungeon/simulation'],
        forbidden: [
            'src/raid/render-*.js',
            'src/raid/*-presentation.js',
            'src/raid/*-vfx.js',
            'src/raid/*-art.js',
            'src/raid/raid-mount-*.js',
            'src/raid/raid-online-*.js',
            'src/raid/{audio,raid-hit-effects,online-client,online-replica}.js',
            'src/dungeon/*-art.js',
        ],
    },
    // Expand this only when a domain's public API has an explicit owner.
    ownedApi: ['src/raid/simulation/archer-specialties.js'],
    data: ['src/raid/boss-roster.js'],
});

import { bloomLint } from './tools/vendor/bloom-lint/preset.mjs';

export default bloomLint({
    files: ['src/**/*.js', 'server/**/*.js'],
    browser: ['src/**/*.js'],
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

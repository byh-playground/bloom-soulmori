import { bloomLint } from './tools/vendor/bloom-lint/preset.mjs';

const pureRaid = ['src/raid/archer-specialties.js', 'src/raid/volley.js'];

export default bloomLint({
    files: ['src/**/*.js', 'server/**/*.js'],
    browser: ['src/**/*.js'],
    simulation: pureRaid,
    // Expand this only when a domain's public API has an explicit owner.
    ownedApi: ['src/raid/archer-specialties.js'],
    legacy: ['archerSpecialty', 'spendRoll', 'advanceRollRefill', 'consumeSeed', 'seedForHit'],
    data: ['src/raid/boss-roster.js'],
});

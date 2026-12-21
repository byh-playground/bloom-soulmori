import { execFileSync } from 'node:child_process';
import { appendFileSync, cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { VERSION, GAMEKIT_VERSION } from '../src/version.js';
import { RAID_COMPATIBILITY } from '../src/raid/network-settings.js';
import { communityActions } from '../src/community/session.js';
import { sdkVersion, validAction } from '../src/vendor/community/bridge.js';
import { packageRaidWorker } from './build-raid-worker.mjs';

if (RAID_COMPATIBILITY.version !== VERSION)
    throw Error('Pages and raid compatibility must use the same game version');
// Publish the exact client contract to the reusable Worker job. The live check runs after deployment.
const healthUrl = readFileSync('index.html', 'utf8').match(
    /<meta\s+name="soulmori-multiplayer-health"\s+content="([^"]+)"/u,
)?.[1];
const workerName = readFileSync('wrangler.toml', 'utf8').match(/^name\s*=\s*"([a-z0-9-]+)"/mu)?.[1];
if (!workerName || healthUrl !== 'https://' + workerName + '.byh-playground.workers.dev/health') {
    throw Error('The Soulmori client and Wrangler must target the same Worker');
}
if (process.env.GITHUB_OUTPUT) {
    const { protocol, version } = RAID_COMPATIBILITY;
    appendFileSync(
        process.env.GITHUB_OUTPUT,
        ['protocol=' + protocol, 'version=' + version, 'health_url=' + healthUrl, ''].join('\n'),
    );
}

const sha =
    process.env.GITHUB_SHA ||
    execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
if (!/^[a-f0-9]{40}$/.test(sha)) throw Error('Expected a full Git commit SHA');
const when = execFileSync('git', ['show', '-s', '--format=%ct', sha], { encoding: 'utf8' }).trim();
const stamp = new Date(Number(when) * 1000).toISOString().replace(/[-:]/g, '').replace('.000', '');
const manifest = JSON.parse(readFileSync('bloom-game.json', 'utf8'));
if (manifest.nightly) throw new Error('Nightly is set only in a published artifact');
const lock = JSON.parse(readFileSync('gamekit.lock.json', 'utf8'));
if (lock.version !== GAMEKIT_VERSION) throw Error('Inconsistent GameKit version');
for (const [directory, entries] of [
    ['src/vendor/gamekit', lock.modules],
    ['scripts/vendor/gamekit', lock.tools],
]) {
    for (const { file, sha256 } of Object.values(entries)) {
        const digest = createHash('sha256')
            .update(readFileSync(directory + '/' + file))
            .digest('hex');
        if (digest !== sha256) throw Error('GameKit hash does not match: ' + file);
    }
}
// A published pad must select a capability that the running document actually offers.
const catalog = JSON.parse(readFileSync('community/hd.json', 'utf8'));
const room = JSON.parse(readFileSync('community/interior.json', 'utf8'));
const pads = new Set(room.pads.map((p) => p.id));
const declared = new Map(catalog.actions.map((a) => [a.id, a.surface]));
if (
    catalog.version !== 3 ||
    catalog.sdk !== sdkVersion ||
    room.version !== 1 ||
    declared.size !== catalog.actions.length ||
    declared.size !== communityActions.length ||
    pads.size !== room.pads.length ||
    !pads.has('exit') ||
    pads.size !== declared.size + 1 ||
    !communityActions.every(
        ({ id, surface, party }) =>
            catalog.actions.find((a) => a.id === id)?.party === party &&
            validAction(id, surface) &&
            declared.get(id) === surface &&
            pads.has(id),
    )
)
    throw Error('The Community SDK, game actions and shrine pads must agree');

// Only the newly built artifacts belong in this generated Pages tree.
rmSync('_site', { recursive: true, force: true });
mkdirSync('_site', { recursive: true });
const publishFiles = ['index.html', 'src', 'manifest.webmanifest', 'sw.js', 'pwa'];
for (const file of publishFiles) cpSync(file, '_site/' + file, { recursive: true });
for (const file of [
    'manifest.json',
    'building.tmj',
    'soul.tsj',
    'tiles0.png',
    'hd.json',
    'building.json',
    'building.png',
    'interior.json',
    'floor.png',
    'hall.png',
    'icons.png',
]) {
    cpSync('community/' + file, '_site/community/' + file);
}
await packageRaidWorker('_site', lock);
writeFileSync('_site/.nojekyll', '');
writeFileSync(
    '_site/bloom-game.json',
    JSON.stringify({ ...manifest, nightly: 'nightly-' + stamp + '-' + sha.slice(0, 12) }, null, 2) +
        '\n',
);
writeFileSync(
    '_site/build.json',
    JSON.stringify(
        { commit: sha, version: VERSION, gamekit: GAMEKIT_VERSION, gamekitDist: lock.distCommit },
        null,
        2,
    ) + '\n',
);

if (manifest.stable) {
    const { version, sha: stableSha } = manifest.stable;
    if (!/^\d+\.\d+\.\d+$/.test(version) || !/^[a-f0-9]{40}$/.test(stableSha)) {
        throw new Error('Malformed Stable pin');
    }
    const tag = 'refs/tags/v' + version;
    const tagged = execFileSync('git', ['rev-parse', tag + '^{commit}'], {
        encoding: 'utf8',
    }).trim();
    if (tagged !== stableSha) throw new Error('Stable tag and pinned source disagree');

    const directory = '_site/stable/' + version;
    mkdirSync(directory, { recursive: true });
    const files = execFileSync('git', ['ls-tree', '--name-only', tagged, '--', ...publishFiles], {
        encoding: 'utf8',
    })
        .trim()
        .split('\n');
    const archive = execFileSync('git', ['archive', '--format=tar', tagged, ...files], {
        maxBuffer: 8 * 1024 * 1024,
    });
    execFileSync('tar', ['-xf', '-', '-C', directory], { input: archive });
    writeFileSync(directory + '/build.json', JSON.stringify({ version, commit: tagged }) + '\n');
}

import { execFileSync } from 'node:child_process';
import { appendFileSync, cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { VERSION, GAMEKIT_VERSION } from '../src/version.js';
import { selectRoomProfile } from '../src/vendor/gamekit/game-server.js';
import { RAID_CHANNELS, RAID_COMPATIBILITY } from '../src/raid/network-settings.js';
import { communityActions } from '../src/community/session.js';
import { sdkVersion, validAction } from '../src/vendor/community/bridge.js';
import { publishRaidReplay } from './build-replay.mjs';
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
const sdk = JSON.parse(readFileSync('src/vendor/community/sdk.lock.json', 'utf8'));
if (
    sdk.sdk !== sdkVersion ||
    sdk.gamekit.tag !== GAMEKIT_VERSION ||
    sdk.gamekit.distCommit !== lock.distCommit
)
    throw Error('Community SDK and GameKit pin disagree');
for (const file of ['bridge.js', 'community.generated.js', 'browser-loader.js']) {
    const bytes = readFileSync('src/vendor/community/' + file);
    if (createHash('sha256').update(bytes).digest('hex') !== sdk.files[file])
        throw Error('Community SDK hash does not match: ' + file);
}
// A published pad must select a capability that the running document actually offers.
const catalog = JSON.parse(readFileSync('community/hd.json', 'utf8'));
const room = JSON.parse(readFileSync('community/interior.json', 'utf8'));
const pads = new Set(room.pads.map((p) => p.id));
const declared = new Map(catalog.actions.map((a) => [a.id, a.surface]));
// The SDK advertises the showcase panel itself; the game declares the rest.
const offered = [{ id: 'showcase', surface: 'panel' }, ...communityActions];
if (
    catalog.version !== 3 ||
    catalog.sdk !== sdkVersion ||
    room.version !== 1 ||
    declared.size !== catalog.actions.length ||
    declared.size !== offered.length ||
    pads.size !== room.pads.length ||
    !pads.has('exit') ||
    !pads.has('ready') ||
    pads.size !== declared.size + 2 ||
    !offered.every(
        ({ id, surface, party }) =>
            catalog.actions.find((a) => a.id === id)?.party === party &&
            validAction(id, surface) &&
            declared.get(id) === surface &&
            pads.has(id),
    )
)
    throw Error('The Community SDK, game actions and shrine pads must agree');

const individual = selectRoomProfile(catalog.rooms, 1);
const group = selectRoomProfile(catalog.rooms, 2);
const panels = offered.filter((a) => a.surface === 'panel');
if (
    catalog.rooms.length !== 2 ||
    !individual ||
    individual.actions.length !== declared.size ||
    !individual.actions.every((id) => declared.has(id)) ||
    !group?.actions.includes('ready') ||
    group.maxPlayers !== RAID_CHANNELS.maxPartySize ||
    group.actions.length !== panels.length + 1 ||
    !panels.every(({ id }) => group.actions.includes(id)) ||
    !communityActions.some((a) => a.id === group.startAction && a.party && a.surface === 'game')
)
    throw Error('Shrine room profiles must offer individual actions or one shared raid');

const ready = room.pads.find((pad) => pad.id === 'ready');
const { left, right, top, bottom } = room.bounds;
if (
    !(ready.radius > 0) ||
    !(
        ready.x - ready.radius >= left &&
        ready.x + ready.radius <= right &&
        ready.y - ready.radius >= top &&
        ready.y + ready.radius <= bottom
    ) ||
    Math.hypot(ready.x - room.spawn[0], ready.y - room.spawn[1]) <= ready.radius ||
    room.pads.some(
        (pad) =>
            pad !== ready &&
            (group.actions.includes(pad.id) || pad.id === 'exit') &&
            Math.hypot(ready.x - pad.x, ready.y - pad.y) <= ready.radius + pad.radius,
    )
)
    throw Error('Ready pad must be walkable, clear of the spawn and other group pads');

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
await publishRaidReplay('_site', sha, lock.distCommit);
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

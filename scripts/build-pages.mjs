import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { VERSION, GAMEKIT_VERSION } from '../src/version.js';
import { RAID_COMPATIBILITY } from '../src/raid/network-settings.js';
import { matchesMultiplayerVersion } from '../src/vendor/gamekit/transport.js';

if (RAID_COMPATIBILITY.version !== VERSION)
    throw Error('Pages and raid compatibility must use the same game version');
if (process.env.SOULMORI_VERIFY_PUBLIC_RELAY === 'true') {
    const index = readFileSync('index.html', 'utf8');
    const healthUrl = index.match(
        /<meta\s+name="soulmori-multiplayer-health"\s+content="([^"]+)"/u,
    )?.[1];
    if (!healthUrl) throw Error('Missing Soulmori raid health URL');
    const response = await fetch(healthUrl, {
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.timeout(6000),
    });
    if (!response.ok || !matchesMultiplayerVersion(RAID_COMPATIBILITY, await response.json()))
        throw Error('Deploy the matching raid Worker before publishing Pages');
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
mkdirSync('_site', { recursive: true });
const publishFiles = ['index.html', 'src', 'manifest.webmanifest', 'sw.js', 'pwa'];
for (const file of publishFiles) cpSync(file, '_site/' + file, { recursive: true });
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

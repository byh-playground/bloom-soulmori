import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { packageRaidWorker } from './build-raid-worker.mjs';
import { RAID_COMPATIBILITY } from '../src/raid/network-settings.js';

const [out, sdk, commit] = process.argv.slice(2);
assert.match(commit ?? '', /^[a-f0-9]{40}$/u);
assert(out && sdk, 'Expected a fresh output directory and a verified candidate SDK manifest');
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const manifest = await readFile(sdk);
const entries = JSON.parse(manifest).modules;
const modules = {};
for (const { file, sha256 } of entries) {
    if (!file.endsWith('.js')) continue;
    assert.match(file, /^[a-z0-9-]+\.js$/u);
    assert.equal(hash(await readFile('src/vendor/gamekit/' + file)), sha256, file);
    modules[file.slice(0, -3)] = { file, sha256 };
}
await mkdir(out);
for (const file of ['index.html', 'src', 'manifest.webmanifest', 'sw.js', 'pwa']) {
    await cp(file, out + '/' + file, { recursive: true });
}
await packageRaidWorker(out, { modules });
await writeFile(out + '/qa-gamekit-manifest.json', manifest);
await writeFile(
    out + '/build.json',
    JSON.stringify({
        commit,
        version: RAID_COMPATIBILITY.version,
        qaProtocol: RAID_COMPATIBILITY.protocol,
        qaGameKitManifest: hash(manifest),
        qaGameKitModules: Object.values(modules).map(({ file }) => file),
        gamekitDist: null,
    }),
);
console.log(hash(manifest));

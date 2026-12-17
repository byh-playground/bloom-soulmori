import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { isolateQaSource, qaPresentationPaths } from './qa-multiplayer-paint.mjs';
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
// Transform only the QA copy, before hashes are generated. The host keeps the
// real renderer; load peers skip shader warmup and draws. Worker bytes are kept exact.
let isolatedViews = 0;
for (const pathname of qaPresentationPaths) {
    const file = out + pathname;
    const original = await readFile(file, 'utf8');
    const { source, isolated } = isolateQaSource(
        pathname,
        original,
        'window.__qaSuppressWebGlDraw',
        true,
    );
    if (isolated) isolatedViews++;
    if (source !== original) await writeFile(file, source);
}
assert.equal(isolatedViews, 2, 'QA presentation transforms did not match expected paint phases');
// Reuse the production worker's existing 250ms diagnostic response; do not
// infer the worker backlog from sockets that Chromium attributes to a different target.
const debugFile = out + '/src/raid/raid-worker-debug.js';
const debug = await readFile(debugFile, 'utf8');
assert(debug.includes("        if (event.type === 'status')"));
await writeFile(
    debugFile,
    debug.replace(
        "        if (event.type === 'status')",
        `        if (event.type === 'diagnostic' && Number.isFinite(event.confirmedBacklog)) {
            (window.__qaBacklog ??= []).push({
                at: Date.now(),
                ticks: event.confirmedBacklog,
                received: event.receivedTick,
                applied: event.appliedTick,
                predicted: event.tick,
                rttMs: event.rttMs,
                sealDrain: event.sealDrain,
            });
            if (window.__qaBacklog.length > 256) window.__qaBacklog.shift();
        }
        if (event.type === 'status')`,
    ),
);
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

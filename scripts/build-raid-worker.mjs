import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { stageBrowserRelease, verifyBrowserRelease } from './vendor/gamekit/browser-build.mjs';
import { build } from 'esbuild';
import { buildPwaRelease, buildPwaSimulationAssets } from './vendor/gamekit/pwa-build.mjs';

async function bundleAuthority() {
    const { outputFiles, metafile } = await build({
        entryPoints: ['src/raid/raid-worker-runtime.js'],
        bundle: true,
        format: 'esm',
        minify: true,
        metafile: true,
        write: false,
    });
    if (
        outputFiles.length !== 1 ||
        Object.values(metafile.outputs).some(({ imports }) => imports.length > 0)
    ) {
        throw Error('Raid worker runtime must ship as a single self-contained module');
    }
    return outputFiles[0].contents;
}

async function sdkAsset(lock, name) {
    const entry = lock.modules[name];
    if (!entry || entry.file !== name + '.js') throw Error('Missing pinned GameKit asset: ' + name);
    return { bytes: await readFile('src/vendor/gamekit/' + entry.file), sha256: entry.sha256 };
}

export async function packageRaidWorker(out, lock) {
    const [runtime, host, worker] = await Promise.all([
        bundleAuthority(),
        sdkAsset(lock, 'simulation-host'),
        sdkAsset(lock, 'simulation-host-worker'),
    ]);
    await buildPwaSimulationAssets({
        out,
        assetDirectory: 'pwa/raid-worker',
        entry: 'src/raid/raid-worker-urls.js',
        runtime,
        host,
        worker,
    });
    await stageBrowserRelease({
        outDir: out,
        community: true,
        external: ['src/raid/raid-worker-urls.js'],
    });
    await buildPwaRelease({ html: resolve(out, 'index.html'), out, check: false });
    await verifyBrowserRelease({ outDir: out, community: true });
}

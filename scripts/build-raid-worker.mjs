import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { build } from 'esbuild';
import { buildPwaRelease } from './vendor/gamekit/pwa-build.mjs';

function sha256(bytes) {
    return createHash('sha256').update(bytes).digest('hex');
}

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

export async function packageRaidWorker(out, lock) {
    const directory = resolve(out, 'pwa/raid-worker');
    await rm(directory, { recursive: true, force: true });
    await mkdir(directory, { recursive: true });

    async function writeArtifact(name, bytes, expectedHash) {
        const hash = sha256(bytes);
        if (expectedHash && expectedHash !== hash)
            throw Error('GameKit worker hash does not match: ' + name);
        const filename = name + '-' + hash + '.js';
        await writeFile(resolve(directory, filename), bytes);
        return '../../pwa/raid-worker/' + filename;
    }
    async function vendorAsset(name) {
        const entry = lock.modules[name];
        if (!entry || entry.file !== name + '.js' || !/^[0-9a-f]{64}$/u.test(entry.sha256))
            throw Error('Missing pinned GameKit worker asset: ' + name);
        return writeArtifact(
            name,
            await readFile('src/vendor/gamekit/' + entry.file),
            entry.sha256,
        );
    }
    const [host, worker, runtime] = await Promise.all([
        vendorAsset('simulation-host'),
        vendorAsset('simulation-host-worker'),
        bundleAuthority().then((bytes) => writeArtifact('raid-worker-runtime', bytes)),
    ]);
    await writeFile(
        resolve(out, 'src/raid/raid-worker-urls.js'),
        [
            'export { createSimulationHost } from ' + JSON.stringify(host) + ';',
            'export const RAID_WORKER_URLS = Object.freeze({',
            '    runtimeModuleUrl: new URL(' + JSON.stringify(runtime) + ', import.meta.url),',
            '    workerUrl: new URL(' + JSON.stringify(worker) + ', import.meta.url),',
            '});',
            '',
        ].join('\n'),
    );
    // The Worker constructor does not inherit the HTML import map: filenames carry
    // immutable identity. Including those files in the PWA graph also changes the
    // HTML release key even when only worker-side code changes.
    await buildPwaRelease({
        html: resolve(out, 'index.html'),
        out,
        assetDirectories: [directory],
        check: false,
    });
}

import { readFile, writeFile } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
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
    await bundleBrowser(out);
    const html = resolve(out, 'index.html');
    await buildPwaRelease({ html, out, check: false });
    const release = await readFile(html, 'utf8');
    const entries = release.match(/<link\b[^>]*\bdata-community-entry\b[^>]*>/gu) ?? [];
    if (
        entries.length !== 1 ||
        !entries[0].includes('rel="modulepreload"') ||
        !/href="\.\/src\/app\/mount-raid\.js\?release=[a-f0-9]{24}"/u.test(entries[0]) ||
        !entries[0].includes('integrity="sha256-')
    )
        throw Error('Expected one pinned Community raid modulepreload');
}

async function bundleBrowser(out) {
    // Only rewrite staged browser entries. Keep library and content-addressed
    // worker imports external, and split combat and bosses from the menu.
    const src = resolve(out, 'src');
    const app = resolve(src, 'app');
    await build({
        absWorkingDir: src,
        entryPoints: ['main.js', 'raid/mount-raid.js'],
        bundle: true,
        format: 'esm',
        splitting: true,
        entryNames: '[name]',
        chunkNames: '[name]-[hash]',
        outdir: app,
        external: ['three'],
        plugins: [
            {
                name: 'keep-shared-modules',
                setup(builder) {
                    builder.onResolve(
                        { filter: /(?:^|\/)(?:vendor\/|raid-worker-urls\.js$)/ },
                        ({ path, resolveDir }) => ({
                            path: relative(app, resolve(resolveDir, path)).replaceAll('\\', '/'),
                            external: true,
                        }),
                    );
                },
            },
        ],
    });
    const html = resolve(out, 'index.html');
    const source = await readFile(html, 'utf8');
    await writeFile(
        html,
        source
            .replaceAll('./src/main.js', './src/app/main.js')
            .replaceAll('./src/raid/mount-raid.js', './src/app/mount-raid.js'),
    );
}

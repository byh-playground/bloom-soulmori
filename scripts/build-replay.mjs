import { build } from 'esbuild';
import { resolve } from 'node:path';
import { publishReplay } from './vendor/gamekit/replay-build.mjs';
import { SIMULATION_VERSION } from '../src/raid/raid-journal.js';
import { VERSION } from '../src/version.js';

export async function publishRaidReplay(directory, revision, sdk) {
    const { outputFiles, metafile } = await build({
        entryPoints: ['src/raid/raid-replay-player.js'],
        write: false,
        metafile: true,
        bundle: true,
        format: 'iife',
        minify: true,
        platform: 'browser',
    });
    if (
        outputFiles.length !== 1 ||
        Object.values(metafile.outputs).some((output) => output.imports.length)
    ) {
        throw Error('재생 Worker는 외부 요청 없이 동작해야 합니다.');
    }
    const manifest = await publishReplay({
        directory: resolve(directory, 'replay'),
        gameId: 'bloom-soulmori',
        version: VERSION,
        firstVersion: '0.29.0',
        simulationVersion: SIMULATION_VERSION,
        sdk,
        revision,
        entry: outputFiles[0].contents,
    });
    if (!manifest.builds[VERSION]) throw Error('현재 빌드의 리플레이가 없습니다.');
}

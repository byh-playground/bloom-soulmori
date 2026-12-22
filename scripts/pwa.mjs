import { copyFile, cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { format, resolveConfig } from 'prettier';
import { chromium } from 'playwright';
import { buildPwa } from './vendor/gamekit/pwa-build.mjs';

const executablePath = process.env.PWA_CHROMIUM_EXECUTABLE;
const browser = executablePath ? { launch: () => chromium.launch({ executablePath }) } : chromium;

const temporary = await mkdtemp(join(tmpdir(), 'soulmori-pwa-'));
const check = process.argv.includes('--check');
const htmlPath = 'index.html';
const generatedHtml = join(temporary, htmlPath);
const metadataBlock = /<!-- bloom-pwa:start -->[\s\S]*?<!-- bloom-pwa:end -->/;

try {
    // Only Pages staging owns release URLs. Never write deployment SRI into the editable game.
    const html = await readFile(htmlPath, 'utf8');
    const existingMetadata = html.match(metadataBlock)?.[0];
    if (!existingMetadata) throw new Error('Missing GameKit PWA metadata block in index.html');
    await writeFile(
        generatedHtml,
        '<!doctype html><html><head>\n' + existingMetadata + '\n</head><body></body></html>\n',
    );
    await Promise.all([
        cp('pwa', join(temporary, 'pwa'), { recursive: true }),
        ...['manifest.webmanifest', 'sw.js'].map((file) => copyFile(file, join(temporary, file))),
    ]);
    const result = await buildPwa({
        chromium: browser,
        name: '소울모리',
        shortName: '소울모리',
        description: '쓰러진 자리에서, 영혼과 다시 싸워라.',
        lang: 'ko',
        icon: 'src/assets/app-icon.svg',
        maskableIcon: 'src/assets/app-icon.svg',
        share: 'src/assets/app-share.svg',
        themeColor: '#182b26',
        backgroundColor: '#182b26',
        startUrl: './',
        scope: './',
        crossOriginIsolation: true,
        siteUrl: 'https://byh-playground.github.io/bloom-soulmori/',
        html: generatedHtml,
        out: temporary,
        check,
    });
    if (!check) {
        for (const file of result.changed) {
            if (file !== htmlPath) await copyFile(join(temporary, file), file);
        }
        const generatedMetadata = (await readFile(generatedHtml, 'utf8')).match(metadataBlock)?.[0];
        if (!generatedMetadata) throw new Error('GameKit did not generate the PWA metadata block');
        if (result.changed.includes(htmlPath)) {
            const config = await resolveConfig(htmlPath);
            const formatted = await format(html.replace(metadataBlock, generatedMetadata), {
                ...config,
                filepath: htmlPath,
            });
            await writeFile(htmlPath, formatted);
        }
    }
    console.log('PWA files:', result);
} finally {
    await rm(temporary, { recursive: true, force: true });
}

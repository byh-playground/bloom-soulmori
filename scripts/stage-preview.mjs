import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
if (!existsSync('server/cloudflare/worker.js') || existsSync('preview-public')) {
    throw new Error(
        'Run from a fresh patched Soulmori checkout, without a preview-public directory.',
    );
}
const index = readFileSync('index.html', 'utf8');
const main = readFileSync('src/main.js', 'utf8');
const meta = 'name="soulmori-multiplayer-health" content=""';
const config = 'const healthUrl = localRelay || healthMeta?.content.trim();';
if (!index.includes(meta) || !main.includes(config)) throw new Error('Unexpected checkout.');
mkdirSync('preview-public');
cpSync('src', 'preview-public/src', { recursive: true });
writeFileSync(
    'preview-public/index.html',
    index
        .replace(meta, 'name="soulmori-multiplayer-health" content="/health"')
        .replace(
            '<title>SOULMORI · Soul Raid v8.2</title>',
            '<title>SOULMORI · 30 TPS 검수판</title>',
        ),
);
writeFileSync(
    'preview-public/src/main.js',
    main.replace(
        config,
        'const relayConfig = localRelay || healthMeta?.content.trim();\nconst healthUrl = relayConfig ? new URL(relayConfig, location.href).href : null;',
    ),
);

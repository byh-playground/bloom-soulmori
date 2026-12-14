import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { startLocalRelay } from '../server/local.js';
import { RAID_SNAPSHOT_INTERVAL_TICKS } from '../src/raid/network-settings.js';
import { runMixedCompatibility } from './vendor/bloom-reference/multiplayer-qa/mixed-compat.mjs';
import {
    resolveSnapshot,
    serveGitSnapshot,
} from './vendor/bloom-reference/multiplayer-qa/git-snapshot-server.mjs';
import { soulmoriPeer } from './qa-multiplayer-peer.mjs';

const cwd = fileURLToPath(new URL('..', import.meta.url));
const knownBaseline = 'f57d65250edce8717bd9b0a62c902ba5a04c1555';
const allowed = (path) => path === 'index.html' || path.startsWith('src/');
const { values } = parseArgs({
    options: {
        baseline: { type: 'string', default: knownBaseline },
        candidate: { type: 'string' },
        'browser-executable': { type: 'string' },
        'software-webgl': { type: 'boolean' },
        'full-render': { type: 'boolean' },
        help: { type: 'boolean' },
    },
});

function launchBrowser() {
    return chromium.launch({
        executablePath: values['browser-executable'],
        args: [
            '--disable-renderer-backgrounding',
            '--disable-background-timer-throttling',
            '--disable-backgrounding-occluded-windows',
            ...(values['software-webgl']
                ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']
                : []),
        ],
    });
}

async function openPage(browser) {
    const context = await browser.newContext({
        viewport: { width: 430, height: 530 },
        reducedMotion: 'reduce',
        serviceWorkers: 'block',
    });
    // Non-loopback resources, including a historical build's default relay, are out of scope.
    await context.route(
        (url) => ['http:', 'https:'].includes(url.protocol) && url.hostname !== '127.0.0.1',
        (route) => route.abort('blockedbyclient'),
    );
    await context.routeWebSocket(
        (url) => url.hostname !== '127.0.0.1',
        (socket) => socket.close({ code: 1008, reason: 'Local multiplayer QA only' }),
    );
    return context.newPage();
}

async function smokeRenderedCandidate(browser, candidateOrigin) {
    const relay = await startLocalRelay({ port: 0 });
    let page;
    try {
        page = await openPage(browser);
        const peer = soulmoriPeer({
            page,
            label: 'rendered candidate',
            origin: candidateOrigin ?? relay.url,
            relay: relay.url,
            fullRender: values['full-render'] === true,
        });
        await peer.open();
        await page
            .locator('#canvas-container canvas')
            .waitFor({ state: 'visible', timeout: 15000 });
        await page.waitForFunction(
            () => (window.__soulmoriMotion?.()?.renderFrame ?? 0) > 0,
            null,
            { timeout: 20000 },
        );
        const distance = await peer.move();
        if (!(distance > 0)) throw Error('Rendered candidate did not respond to movement');
        await peer.checkErrors();
        return distance;
    } finally {
        try {
            await page?.context().close();
        } finally {
            await relay.close();
        }
    }
}

async function main() {
    let baseline, candidate, relay, browser;
    try {
        baseline = await serveGitSnapshot({ cwd, ref: values.baseline, allow: allowed });
        if (values.candidate)
            candidate = await serveGitSnapshot({ cwd, ref: values.candidate, allow: allowed });
        // Always use the current checkout relay. Both browser origins point to it.
        relay = await startLocalRelay({ port: 0 });
        browser = await launchBrowser();
        const renderedMovement = await smokeRenderedCandidate(browser, candidate?.url);
        console.log('rendered candidate moved ' + renderedMovement.toFixed(2) + ' world units');
        const common = { relay: relay.url, fullRender: false, networkOnly: true };
        const check = await runMixedCompatibility({
            leadTicks: 28 * RAID_SNAPSHOT_INTERVAL_TICKS,
            captureAttempts: 5,
            baseline: soulmoriPeer({
                ...common,
                page: await openPage(browser),
                label: 'baseline',
                origin: baseline.url,
            }),
            candidate: soulmoriPeer({
                ...common,
                page: await openPage(browser),
                label: 'candidate',
                origin: candidate?.url ?? relay.url,
            }),
            checkpoint({ phase, tick, sha256 }) {
                console.log(phase + ' confirmed tick ' + tick + ' ' + sha256.slice(0, 12));
            },
        });
        console.log(
            JSON.stringify(
                {
                    baseline: baseline.sha,
                    candidate:
                        candidate?.sha ?? 'working-tree:' + (await resolveSnapshot(cwd, 'HEAD')),
                    renderedCandidate: {
                        cadence: values['full-render'] ? 'normal-target' : 'local-debug-5Hz',
                        movement: renderedMovement,
                    },
                    mixed: 'rendering-isolated, real WebSocket and input',
                    ...check,
                },
                null,
                2,
            ),
        );
    } finally {
        // Browser first so page network traffic cannot keep the local servers alive.
        try {
            await browser?.close();
        } finally {
            await Promise.all([baseline?.close(), candidate?.close(), relay?.close()]);
        }
    }
}

if (values.help) {
    console.log(
        'npm run qa:multiplayer -- [--baseline <git-ref>] [--candidate <git-ref>] [--full-render]',
    );
    console.log(
        'Defaults: f57d652 baseline, candidate working tree, current loopback relay (no live server).',
    );
    console.log('Optional headless flags: --software-webgl --browser-executable <path>.');
} else {
    await main().catch((error) => {
        console.error('Mixed compatibility failed:', error.message);
        if (error.cause) console.error(error.cause.message);
        process.exitCode = 1;
    });
}

import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { startLocalRelay } from '../server/local.js';

function fixture(count) {
    const roster = Array.from({ length: count }, (_, i) => 'p' + i);
    const firstTick = 10;
    const length = 35;
    return {
        config: {
            epoch: 3,
            groupId: 'qa-replay',
            seed: 99,
            firstTick,
            exclusiveEnd: firstTick + length,
            roster,
        },
        seals: Array.from({ length }, (_, i) => ({
            fromTick: firstTick + i,
            toTick: firstTick + i + 1,
            commands: roster.map((playerId, playerIndex) => ({
                playerId,
                playerIndex,
                order: playerIndex,
                sequence: 5000000000 + i,
                payload: [128 + (i % 3), 128, 0],
            })),
        })),
    };
}

const path = process.argv[2];
const tape = path
    ? JSON.parse(await readFile(path, 'utf8'))
    : fixture(Number(process.env.MESH_LAB_PEERS ?? 4));
const legMs = Number(process.env.MESH_LAB_LEG_MS ?? 14);
const memory = process.env.MESH_LAB_INTERNAL_MEMORY === '1';
const repeat = Number(process.env.MESH_LAB_TRIALS ?? 2);
const fault = process.env.MESH_LAB_FAULTS === '1';
if (
    !Number.isInteger(repeat) ||
    repeat < 1 ||
    repeat > 10 ||
    !Number.isFinite(legMs) ||
    legMs < 0 ||
    legMs > 40
)
    throw Error('Invalid replay QA controls');

const site = await startLocalRelay({ port: 0 });
let browser;
try {
    browser = await chromium.launch({
        executablePath: process.env.CHROME_EXECUTABLE_PATH,
        args: [
            '--allow-loopback-in-peer-connection',
            '--disable-features=WebRtcHideLocalIpsWithMdns',
        ],
    });
    for (let i = 0; i < repeat; i++) {
        const page = await browser.newPage();
        try {
            await page.route(site.url + '/scripts/fixtures/qa-mesh-replay.mjs', async (route) =>
                route.fulfill({
                    contentType: 'text/javascript',
                    body: await readFile(
                        new URL('./fixtures/qa-mesh-replay.mjs', import.meta.url),
                        'utf8',
                    ),
                }),
            );
            await page.route(site.url + '/mesh-replay-lab', (route) =>
                route.fulfill({
                    contentType: 'text/html',
                    body: '<!doctype html><title>Canonical replay</title>',
                }),
            );
            await page.goto(site.url + '/mesh-replay-lab');
            const result = await page.evaluate(
                async ({ input, reverse, options }) => {
                    const { replayCanonicalTape, compareCanonicalReplays } =
                        await import('/scripts/fixtures/qa-mesh-replay.mjs');
                    const run = (mode) => replayCanonicalTape(input, mode, options);
                    const [star, mesh] = reverse
                        ? [await run('mesh'), await run('star')].reverse()
                        : [await run('star'), await run('mesh')];
                    return compareCanonicalReplays(star, mesh, input.config.roster);
                },
                { input: tape, reverse: i % 2 === 1, options: { legMs, memory, fault } },
            );
            console.log(
                JSON.stringify({
                    carrier: memory ? 'diagnostic-memory' : 'native-webrtc',
                    tape: path ? 'captured-canonical' : 'fixture',
                    legMs,
                    fault,
                    trial: i,
                    result,
                }),
            );
        } finally {
            await page.close();
        }
    }
} finally {
    await browser?.close();
    await site.close();
}

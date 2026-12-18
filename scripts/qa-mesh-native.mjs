import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { startLocalRelay } from '../server/local.js';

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
    const page = await browser.newPage();
    await page.route(site.url + '/scripts/fixtures/mesh-*.mjs', async (route) => {
        const filename = new URL(route.request().url()).pathname.split('/').at(-1);
        if (!['mesh-native.mjs', 'mesh-seal.mjs'].includes(filename)) return route.abort();
        await route.fulfill({
            contentType: 'text/javascript',
            body: await readFile(new URL('./fixtures/' + filename, import.meta.url), 'utf8'),
        });
    });
    await page.route(site.url + '/mesh-lab', (route) =>
        route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>RTC Lab</title>' }),
    );
    await page.goto(site.url + '/mesh-lab');
    const count = Number(process.env.MESH_LAB_PEERS ?? 4);
    const legMs = Number(process.env.MESH_LAB_LEG_MS ?? 14);
    const faults = process.env.MESH_LAB_FAULTS === '1';
    const repeat = Number(process.env.MESH_LAB_TRIALS ?? 1);
    const traces = [];
    for (let trial = 0; trial < repeat; trial++) {
        const run = (arm) =>
            page.evaluate(
                async (options) => {
                    const { runNativeMesh } = await import('/scripts/fixtures/mesh-native.mjs');
                    return runNativeMesh(options);
                },
                { arm, count, legMs, faults, memory: process.env.MESH_LAB_INTERNAL_MEMORY === '1' },
            );
        const [a, b] =
            trial % 2
                ? [await run('mesh'), await run('star')].reverse()
                : [await run('star'), await run('mesh')];
        assert.deepEqual(b.canonical, a.canonical, 'A/B host command payload/order must match');
        assert.deepEqual(b.hashes, a.hashes, 'A/B confirmed world must match');
        const byteTotals = ({ events }) =>
            events
                .filter(({ kind }) => kind === 'tx')
                .reduce(
                    (total, { lane, bytes }) => ({ ...total, [lane]: (total[lane] ?? 0) + bytes }),
                    {},
                );
        console.log(
            JSON.stringify({
                trial,
                count,
                legMs,
                faults,
                hash: a.hashes[0],
                starLinks: a.connections,
                meshLinks: b.connections,
                repairs: b.repairs,
                canonicalInputs: a.canonical.flatMap((entry) => entry[1]).length,
                bytes: { star: byteTotals(a), mesh: byteTotals(b) },
            }),
        );
        traces.push({ star: a, mesh: b });
    }
    if (process.env.MESH_LAB_TRACE)
        await writeFile(process.env.MESH_LAB_TRACE, JSON.stringify(traces));
} finally {
    await browser?.close();
    await site.close();
}

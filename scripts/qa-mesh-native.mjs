import { compareMeshAndStar } from './qa-mesh-ab-sampler.mjs';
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
    let paired = 0;
    const required = Number(process.env.MESH_LAB_MIN_MATCHES ?? repeat);
    assert.ok(Number.isInteger(required) && required > 0 && required <= repeat);
    for (let trial = 0; trial < repeat; trial++) {
        const run = (arm) =>
            page.evaluate(
                async (options) => {
                    const { runNativeMesh } = await import('/scripts/fixtures/mesh-native.mjs');
                    return runNativeMesh(options);
                },
                {
                    arm,
                    count,
                    legMs,
                    faults,
                    memory: process.env.MESH_LAB_INTERNAL_MEMORY === '1',
                    mode: process.env.MESH_LAB_MODE ?? 'fixture',
                },
            );
        const [a, b] =
            trial % 2
                ? [await run('mesh'), await run('star')].reverse()
                : [await run('star'), await run('mesh')];
        const mismatch = a.canonical.findIndex(
            (tick, i) => JSON.stringify(tick) !== JSON.stringify(b.canonical[i]),
        );
        if (mismatch >= 0) {
            // Each run has independently checked all peers against its own terminal checkpoint.
            // A native scheduling difference is real but its timings are not apples to apples.
            console.log(
                JSON.stringify({
                    trial,
                    mode: a.config.replay,
                    status: 'unmatched-native-arrival-order',
                    tick: mismatch,
                    starCanonical: a.canonical[mismatch],
                    meshCanonical: b.canonical[mismatch],
                    starHash: a.hashes[0],
                    meshHash: b.hashes[0],
                }),
            );
            traces.push({ star: a, mesh: b, matched: false });
            continue;
        }
        assert.deepEqual(b.hashes, a.hashes, 'Matched A/B confirmed world must match');
        paired++;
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
        const report = compareMeshAndStar({ ...a, mode: 'star' }, { ...b, mode: 'mesh' });
        assert.ok(report.promotableParity, 'Trace proof parity failed');
        const summarize = ({ timing, queue, rollbacks, tx }) => ({
            guestToGuest: Object.fromEntries(
                Object.entries(timing)
                    .filter(([, row]) => row.byRoute.guestToGuest.expected)
                    .map(([k, row]) => [k, row.byRoute.guestToGuest]),
            ),
            remotely: Object.fromEntries(
                Object.entries(timing)
                    .filter(([k]) => k.startsWith('seal'))
                    .map(([k, row]) => [k, row]),
            ),
            backlogMax: Math.max(...Object.values(queue).map(({ max }) => max ?? 0)),
            backlogP95: Math.max(...Object.values(queue).map(({ p95 }) => p95 ?? 0)),
            rollbackCount: Object.values(rollbacks).reduce((a, { count }) => a + count, 0),
            rollbackDepthMax: Math.max(
                ...Object.values(rollbacks).map(({ depth }) => depth.max ?? 0),
            ),
            rollbackFrameTailP95Max: Math.max(
                ...Object.values(rollbacks).map(({ cpuMs }) => cpuMs.p95 ?? 0),
            ),
            totalBytes: tx.roomBytes,
            hostBytes: tx.hostBytes,
        });
        console.log(
            JSON.stringify({
                trial,
                mode: a.config.replay,
                measured: a.config.impairment.carrier,
                comparison: { star: summarize(report.star), mesh: summarize(report.mesh) },
                guestToGuestPaired: Object.fromEntries(
                    Object.entries(report.pairedMeshMinusStarMs)
                        .filter(([, row]) => row.byRoute.guestToGuest.coverage.expected)
                        .map(([k, row]) => [k, row.byRoute.guestToGuest]),
                ),
            }),
        );
        traces.push({ star: a, mesh: b, report, matched: true });
    }
    if (process.env.MESH_LAB_TRACE)
        await writeFile(process.env.MESH_LAB_TRACE, JSON.stringify(traces));
    console.log(
        JSON.stringify({
            outcome: 'pairing-coverage',
            attempted: repeat,
            matched: paired,
            unmatched: repeat - paired,
            required,
        }),
    );
    assert.ok(paired >= required, 'Not enough independently matched canonical trials');
} finally {
    await browser?.close();
    await site.close();
}

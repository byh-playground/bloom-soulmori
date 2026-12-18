import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { startLocalRelay } from '../server/local.js';

function summary({ events }) {
    const source = new Map(
        events
            .filter(({ kind, peer }) => kind === 'dispatch' && peer !== 'p0')
            .map((row) => [row.commandId, row]),
    );
    const provision = new Map(
        events
            .filter(({ kind, peer }) => kind === 'provisionReceive' && peer === 'p0')
            .map((row) => [row.commandId, row]),
    );
    const first = events.filter(
        ({ kind, peer, commandId }) =>
            kind === 'firstApply' && peer === 'p0' && source.has(commandId),
    );
    const delay = ({ at, commandId }) => at - source.get(commandId).at;
    const late = first.filter((frame) => delay(frame) > 100);
    const missed = ({ commandId }) => {
        const row = provision.get(commandId);
        return row && row.tick < row.simulationHead;
    };
    const quantile = (rows, p, fn) => {
        const sorted = rows.map(fn).sort((a, b) => a - b);
        return sorted.length ? sorted[Math.ceil(sorted.length * p) - 1] : null;
    };
    return {
        count: first.length,
        firstApplyP50: quantile(first, 0.5, delay),
        firstApplyP95: quantile(first, 0.95, delay),
        firstApplyP99: quantile(first, 0.99, delay),
        missedHeadCount: first.filter(missed).length,
        over100msCount: late.length,
        over100msBehindHead: late.filter(missed).length,
        over100msResimulated: late.filter(({ resimulating }) => resimulating).length,
        lateByGuest: Object.fromEntries(
            [...new Set([...source.values()].map(({ peer }) => peer))].map((peer) => [
                peer,
                late.filter(({ commandId }) => source.get(commandId).peer === peer).length,
            ]),
        ),
    };
}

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
        const file = new URL(route.request().url()).pathname.split('/').at(-1);
        if (!['mesh-native.mjs', 'mesh-seal.mjs'].includes(file)) return route.abort();
        await route.fulfill({
            contentType: 'text/javascript',
            body: await readFile(new URL('./fixtures/' + file, import.meta.url), 'utf8'),
        });
    });
    await page.route(site.url + '/phase-lab', (route) =>
        route.fulfill({
            contentType: 'text/html',
            body: '<!doctype html><title>Host phase lab</title>',
        }),
    );
    await page.goto(site.url + '/phase-lab');
    let matched = 0;
    const attemptCount = Number(process.env.MESH_PHASE_TRIALS ?? 2);
    const senderRotation = Number(process.env.MESH_PHASE_SENDER_ROTATE ?? 0);
    const advanceRotation = Number(process.env.MESH_PHASE_ADVANCE_ROTATE ?? 0);
    for (let index = 0; index < attemptCount; index++) {
        const cases = index % 2 ? ['20hz', 'accept', '40hz'] : ['40hz', 'accept', '20hz'];
        const results = {};
        for (const phase of cases)
            results[phase] = await page.evaluate(
                async ({ hostPreview, memory, senderRotation, advanceRotation }) => {
                    const { runNativeMesh } = await import('/scripts/fixtures/mesh-native.mjs');
                    return runNativeMesh({
                        arm: 'star',
                        count: 8,
                        legMs: 14,
                        faults: false,
                        mode: 'raid',
                        hostPreview,
                        memory,
                        senderRotation,
                        advanceRotation,
                    });
                },
                {
                    hostPreview: phase,
                    memory: process.env.MESH_LAB_INTERNAL_MEMORY === '1',
                    senderRotation,
                    advanceRotation,
                },
            );
        const reference = results['40hz'];
        const parity = Object.values(results).every(
            (run) =>
                JSON.stringify(run.canonical) === JSON.stringify(reference.canonical) &&
                JSON.stringify(run.hashes) === JSON.stringify(reference.hashes),
        );
        matched += Number(parity);
        console.log(
            JSON.stringify({
                index,
                parity,
                senderRotation,
                advanceRotation,
                carrier: reference.config.impairment.carrier,
                protocol: '20 TPS authority and 40 Hz remote Star forward unchanged',
                ...(parity
                    ? {
                          guestToHost: Object.fromEntries(
                              Object.entries(results).map(([key, run]) => [key, summary(run)]),
                          ),
                      }
                    : {}),
            }),
        );
    }
    assert.ok(matched >= 1, 'No strict native matched host phase comparison');
} finally {
    await browser?.close();
    await site.close();
}

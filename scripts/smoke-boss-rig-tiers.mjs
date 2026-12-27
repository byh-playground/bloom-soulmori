import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { startLocalRelay } from '../server/local.js';

const relay = await startLocalRelay({ port: 0 });
let browser;
try {
    browser = await chromium.launch({
        args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    });
    const rigs = ['BearRig', 'BoarRig', 'ToadRig', 'WyvernRig', 'BoarRig', 'GiantRig'];
    for (const [index, rigClass] of rigs.entries()) {
        const tier = index + 1;
        const page = await browser.newPage({ viewport: { width: 960, height: 640 } });
        const errors = [];
        page.on('pageerror', (error) => errors.push(error.message));
        try {
            await page.goto(relay.url + '/?scene=R4&debug=1&tier=' + tier);
            await page.waitForFunction(() => window.__soulmoriMotion?.()?.renderFrame > 2, null, {
                timeout: 30000,
            });
            const first = await page.evaluate(() => window.__soulmoriMotion());
            await page.waitForFunction(
                (prior) => window.__soulmoriMotion?.()?.renderFrame > prior,
                first.renderFrame,
                { timeout: 15000 },
            );
            const next = await page.evaluate(() => window.__soulmoriMotion());
            assert.equal(next.rigClass, rigClass, 'tier ' + tier);
            assert.equal(next.creatureMounted, tier !== 6);
            assert.equal(next.twinMounted, tier === 5);
            assert.ok(Object.values(next.probes).every((point) => point.every(Number.isFinite)));
            assert.deepEqual(errors, []);
            console.log({
                tier,
                rig: next.rigClass,
                twin: next.twinMounted,
                frames: [first.renderFrame, next.renderFrame],
            });
        } finally {
            await page.close();
        }
    }
} finally {
    await browser?.close();
    await relay.close();
}

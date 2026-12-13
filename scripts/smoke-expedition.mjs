// Run all six encounters, or pass selected tiers, e.g. node scripts/smoke-expedition.mjs 2 5.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { startLocalRelay } from '../server/local.js';
import { bossForTier } from '../src/raid/boss-roster.js';

const tiers = process.argv.length > 2 ? process.argv.slice(2).map(Number) : [1, 2, 3, 4, 5, 6];
const output = join(tmpdir(), 'soulmori-expedition');
await mkdir(output, { recursive: true });
const relay = await startLocalRelay({ port: 0 });
relay.setAvailable(false);
const health = relay.url + '/health';
const query = new URLSearchParams({ debug: 1, manual: 1, relay: health });

async function checkTier(browser, tier) {
    const expected = bossForTier(tier);
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.stack || error.message));
    page.on('console', (message) => {
        if (message.type() === 'error') errors.push(message.location().url + ' ' + message.text());
    });
    try {
        // The development relay serves only index.html and src/. Serve the real icon for Chrome.
        for (const path of ['/favicon.ico', '/pwa/icon-192.png']) {
            await page.route(relay.url + path, (route) =>
                route.fulfill({ path: join(import.meta.dirname, '../pwa/icon-192.png') }),
            );
        }
        // Seed an isolated origin before the main menu reads progression.
        await page.goto(health);
        await page.evaluate(async (stage) => {
            const { createProgressSave } = await import('/src/progression/storage.js');
            const save = createProgressSave(() => 42);
            await save.load();
            await save.update((profile) => {
                profile.clears.fill(1, 0, stage - 1);
            });
        }, tier);
        await page.goto(relay.url + '/?' + query);
        await page.locator('.main-play').click();
        await page.waitForFunction(
            () => window.__soulmoriCapture || document.querySelector('.load-back'),
        );
        assert.ok(await page.evaluate(() => !!window.__soulmoriCapture), 'Raid failed to mount');
        await page.locator('#raid-settings-toggle').click();
        const sound = page.locator('#raid-sound');
        for (const pressed of ['true', 'false']) {
            assert.equal(await sound.getAttribute('aria-pressed'), pressed);

            await sound.click();
        }
        assert.equal(await sound.getAttribute('aria-pressed'), 'true');
        await page.locator('#raid-settings-close').click();
        await page.evaluate(async () => {
            const game = window.__soulmoriCapture;
            const { createRaidCheckpointCodec } = await import('/src/raid/checkpoint.js');
            window.startExpeditionCheck = createRaidCheckpointCodec(game.checkpoint).save();
            game.step(48);
        });
        const path = join(output, 'tier-' + tier + '.png');
        await page.screenshot({ path });
        const { initial, restored, first, replay } = await page.evaluate(async () => {
            const { createRaidCheckpointCodec } = await import('/src/raid/checkpoint.js');
            const game = window.__soulmoriCapture;
            const codec = createRaidCheckpointCodec(game.checkpoint);
            const checkpoint = codec.saveGraph();
            const initial = game.snapshot();
            const run = () => {
                game.step(1, [255, 128, 1]);
                const snapshot = game.step(50);
                const { boss, castSequence } = game.checkpoint();
                return { snapshot, fields: boss.fields, action: boss.action, castSequence };
            };
            const first = run();
            const restored = game.restore(codec.loadGraph(checkpoint));
            return { initial, restored, first, replay: run() };
        });
        assert.equal(initial.tick, 48);
        assert.deepEqual(restored, initial);
        assert.equal(first.snapshot.tick, 99);
        assert.deepEqual(replay, first);
        assert.equal(await page.locator('#raid-stage').innerText(), tier + '단계');
        assert.equal(await page.locator('.boss-header strong').innerText(), expected.name);
        // Replay from the first frame and dash into the first contact on purpose.
        const contact = await page.evaluate(async () => {
            const game = window.__soulmoriCapture;
            const { createRaidCheckpointCodec } = await import('/src/raid/checkpoint.js');
            const codec = createRaidCheckpointCodec(game.checkpoint);
            const start = window.startExpeditionCheck;
            game.restore(codec.load(start));
            const beforeHit = codec.saveGraph();
            let tick = 0;
            const hp = game.snapshot().playerHp;
            while (++tick <= 150 && game.step(1).playerHp === hp) {}
            if (tick > 150) return null;
            const hitHp = game.snapshot().playerHp;
            const afterHit = codec.saveGraph();
            // 합류용 과거 확정본을 내보내도 피격 직후의 예측 분기를 유지해야 한다.
            const confirmed = codec.load(codec.exportConfirmed(beforeHit));
            const predicted = codec.saveGraph();
            game.restore(codec.loadGraph(beforeHit));
            game.step(Math.max(0, tick - 2));
            game.step(1, [255, 128, 1]);
            const after = game.step(1);
            codec.saveGraph();
            const replayHp = game.restore(codec.loadGraph(afterHit)).playerHp;
            const predictedHp = game.restore(codec.loadGraph(predicted)).playerHp;
            const confirmedHp = game.restore(confirmed).playerHp;
            return { tick, hp, after: after.playerHp, hitHp, replayHp, predictedHp, confirmedHp };
        });
        assert.ok(contact, 'opening attack must reach the idle player');
        assert.equal(contact.after, contact.hp, 'dash should avoid first contact');
        assert.equal(contact.confirmedHp, contact.hp);
        assert.equal(contact.replayHp, contact.hitHp);
        assert.equal(contact.predictedHp, contact.hitHp);
        console.log('First hit / dash', contact);
        assert.deepEqual(errors, []);
        console.log(tier, expected.name, path);
    } catch (error) {
        if (errors.length) console.error(errors);
        throw error;
    } finally {
        await page.close();
    }
}

let browser;
try {
    browser = await chromium.launch(
        process.env.SOULMORI_CHROME
            ? {
                  channel: 'chrome',
                  args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'],
              }
            : { args: ['--enable-unsafe-swiftshader'] },
    );
    for (const tier of tiers) await checkTier(browser, tier);
} finally {
    await browser?.close();
    await relay.close();
}

// Run every home state, or select stages, e.g. node scripts/smoke-showcase.mjs 2 5 complete.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { startLocalRelay } from '../server/local.js';
import { BossRoster } from '../src/raid/boss-roster.js';

const cases =
    process.argv.length > 2 ? process.argv.slice(2) : ['1', '2', '3', '4', '5', '6', 'complete'];
const output = join(tmpdir(), 'soulmori-showcase');
await mkdir(output, { recursive: true });
const relay = await startLocalRelay({ port: 0 });
relay.setAvailable(false);
const health = relay.url + '/health';
const home = relay.url + '/?' + new URLSearchParams({ debug: 1, relay: health });

async function progress(fixture) {
    const { createProgressSave } = await import('/src/progression/storage.js');
    const save = createProgressSave(() => 42);
    await save.load();
    if (fixture) {
        await save.update((profile) => {
            profile.clears.fill(1, 0, fixture.cleared);
            profile.look = fixture.look;
        });
    }
    return { revision: save.revision, data: save.data };
}

async function checkHome(page, tier, look, completed) {
    const hero = page.locator('#home-hero');
    await hero.waitFor();
    assert.equal(await hero.getAttribute('data-tier'), String(tier));
    assert.equal(await hero.getAttribute('data-look'), look);
    assert.equal(
        await page.locator('.raid-target-caption').innerText(),
        completed ? '최종 보스' : '다음 보스',
    );
    assert.equal(
        await page.locator('.raid-target-info h3').innerText(),
        BossRoster.forTier(tier).name,
    );
    assert.match(
        await page.locator('.raid-target-info span').innerText(),
        new RegExp('^' + tier + '단계'),
    );
}

async function checkPreview(page, tier, look) {
    const iframe = page.locator('#home-hero iframe');
    // The parent reveals the iframe only after the game renders and announces demo-ready.
    await iframe.waitFor({ state: 'visible' });
    const query = new URL(await iframe.getAttribute('src'), page.url()).searchParams;
    assert.equal(query.get('preview'), '1');
    assert.equal(query.get('tier'), String(tier));
    assert.equal(query.get('look'), look);
    const game = iframe.contentFrame();
    const canvas = game.locator('#canvas-container canvas').first();
    await canvas.waitFor({ state: 'visible' });
    assert.ok(await canvas.evaluate((c) => c.width > 0 && c.height > 0));
    // The preview hides the HUD, but these are populated from the mounted encounter.
    assert.equal(
        await game.locator('.boss-header strong').textContent(),
        BossRoster.forTier(tier).name,
    );
    assert.equal(await game.locator('#raid-stage').textContent(), tier + '단계');
    const portrait = game.locator('#mori-card img');
    await portrait.evaluate((img) => img.decode());
    assert.equal(
        await portrait.evaluate((img) => new URL(img.src).pathname),
        '/src/assets/archer-' + look + '.png',
    );
}

async function checkStill(page, tier, look) {
    assert.equal(await page.locator('#home-hero iframe').count(), 0);
    const stage = tier === 1 ? '' : '-' + tier;
    const variant = look === 'feather' ? '' : '-' + look;
    const poster = '/src/assets/raid-entry' + stage + variant + '.webp';
    const background = await page
        .locator('#home-hero')
        .evaluate((hero) => getComputedStyle(hero).backgroundImage);
    assert.ok(background.includes(poster), background);
    await page.evaluate(async (path) => {
        const image = new Image();
        image.src = path;
        await image.decode();
    }, poster);
}

async function checkCase(browser, state) {
    const completed = state === 'complete';
    const tier = completed ? 6 : Number(state);
    const cleared = completed ? 6 : tier - 1;
    const look = ['feather', 'sprout', 'bunny'][cleared % 3];
    const page = await browser.newPage({
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        reducedMotion: 'no-preference',
    });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.stack || error.message));
    page.on('console', (message) => {
        if (message.type() === 'error') errors.push(message.location().url + ' ' + message.text());
    });
    try {
        // The local relay serves only index.html and src/. Supply Chrome's icon from disk.
        for (const path of ['/favicon.ico', '/pwa/icon-192.png']) {
            await page.route(relay.url + path, (route) =>
                route.fulfill({ path: join(import.meta.dirname, '../pwa/icon-192.png') }),
            );
        }
        await page.goto(health);
        const before = await page.evaluate(progress, { cleared, look });
        await page.goto(home);
        await checkHome(page, tier, look, completed);
        await checkPreview(page, tier, look);
        const prefix = join(output, 'stage-' + state);
        await page.screenshot({ path: prefix + '-live.png' });
        if (completed) {
            // Returning from another menu should create a new preview for the same final boss.
            await page.locator('[data-nav="/equipment"]').click();
            await page.locator('#home-hero').waitFor({ state: 'detached' });
            await page.goBack();
            await checkPreview(page, tier, look);
        }
        assert.deepEqual(await page.evaluate(progress), before);
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.reload();
        await checkHome(page, tier, look, completed);
        await checkStill(page, tier, look);
        await page.screenshot({ path: prefix + '-still.png' });
        assert.deepEqual(await page.evaluate(progress), before);
        assert.deepEqual(errors, []);
        console.log(state, BossRoster.forTier(tier).name, look, prefix);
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
    for (const state of cases) await checkCase(browser, state);
} finally {
    await browser?.close();
    await relay.close();
}

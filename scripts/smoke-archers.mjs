// node scripts/smoke-archers.mjs [sprout bunny feather]
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { startLocalRelay } from '../server/local.js';

const looks = process.argv.length > 2 ? process.argv.slice(2) : ['sprout', 'bunny', 'feather'];
const output = join(tmpdir(), 'soulmori-archers');
await mkdir(output, { recursive: true });
const relay = await startLocalRelay({ port: 0 });
relay.setAvailable(false);
const query = new URLSearchParams({ debug: 1, manual: 1, relay: relay.url + '/health' });

async function choose(page, initial, look, path) {
    const dialog = page.locator('#archer-picker');
    await page.locator('[data-archer-picker]').click();
    await dialog.waitFor();
    assert.equal(await dialog.locator('input:checked').inputValue(), initial);
    await dialog.locator('[data-look="' + look + '"]').click();
    assert.equal(await dialog.locator('input:checked').inputValue(), look);
    const portraits = dialog.locator('img');
    assert.equal(await portraits.count(), 3);
    await portraits.evaluateAll((images) => Promise.all(images.map((img) => img.decode())));
    if (path) await page.screenshot({ path });
    await dialog.locator('button[type=submit]').click();
    await dialog.waitFor({ state: 'detached' });
}

async function verifyRaid(page, look, mobile, prefix) {
    await page.locator('.main-play').click();
    await page.waitForFunction(
        () => window.__soulmoriCapture || document.querySelector('.load-back'),
    );
    assert.ok(await page.evaluate(() => !!window.__soulmoriCapture), 'Raid failed to mount');
    const portrait = page.locator('#mori-card img');
    await portrait.evaluate((img) => img.decode());
    assert.equal(
        await portrait.evaluate((img) => new URL(img.src).pathname),
        '/src/assets/archer-' + look + '.png',
    );
    // The compact touch HUD deliberately hides its portrait.
    if (!mobile) assert.ok(await portrait.isVisible());
    await page.screenshot({ path: prefix + '-body.png' });
    const { initial, death, first, replay } = await page.evaluate(async () => {
        const { createRaidCheckpointCodec } = await import('/src/raid/checkpoint.js');
        const game = window.__soulmoriCapture;
        const codec = createRaidCheckpointCodec(game.checkpoint);
        function roster() {
            const { players, units } = game.checkpoint();
            const local = players.find((p) => p.id === 'local');
            const body = units.find((u) => u.isPlayer && u.id === local.unitId);
            const souls = units.filter((u) => u.isUserSoul);
            // Body and souls refer to the same participant via the body's unit ID.
            return {
                look: local.participant.profile.look,
                bodyId: body.id,
                alive: body.fields.hp > 0,
                souls: souls.map((soul) => ({
                    id: soul.id,
                    owner: soul.ownerId,
                    alive: soul.fields.hp > 0,
                })),
            };
        }
        const initial = roster();
        const before = game.checkpoint();
        game.hitPlayer('local', 1000);
        const death = roster();
        const saved = codec.save();
        game.step(32);
        const first = roster();
        // Remove the soul before restoring so replay has to recreate its model.
        game.restore(before);
        game.restore(codec.load(saved));
        game.step(32);
        return { initial, death, first, replay: roster() };
    });
    assert.equal(initial.look, look);
    assert.equal(initial.alive, true);
    assert.equal(initial.souls.length, 0);
    assert.equal(death.alive, false);
    for (const state of [death, first, replay]) {
        assert.equal(state.look, look);
        assert.equal(state.bodyId, initial.bodyId);
        assert.equal(state.souls.length, 1);
        assert.equal(state.souls[0].owner, initial.bodyId);
        assert.equal(state.souls[0].alive, true);
    }
    assert.equal(first.alive, true);
    assert.deepEqual(replay, first);
}

async function checkLook(browser, look, mobile) {
    const viewport = mobile ? { width: 390, height: 844 } : { width: 1280, height: 720 };
    const page = await browser.newPage({ viewport, hasTouch: mobile });
    const prefix = join(output, (mobile ? 'mobile-' : 'desktop-') + look);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.stack || error.message));
    page.on('console', (message) => {
        if (message.type() === 'error') errors.push(message.location().url + ' ' + message.text());
    });
    try {
        // Local relay serves only index.html and src/. Supply Chrome's icon from disk.
        await page.route(relay.url + '/pwa/icon-192.png', (route) =>
            route.fulfill({ path: join(import.meta.dirname, '../pwa/icon-192.png') }),
        );
        await page.goto(relay.url + '/?' + query);
        // Exercise an actual change when switching back to the default.
        if (look === 'feather') await choose(page, 'feather', 'bunny');
        await choose(page, look === 'feather' ? 'bunny' : 'feather', look, prefix + '-picker.png');
        await page.reload();
        const icon = page.locator('[data-archer-picker] img');
        await icon.evaluate((img) => img.decode());
        assert.equal(
            await icon.evaluate((img) => new URL(img.src).pathname),
            '/src/assets/archer-' + look + '.png',
        );
        await page.locator('[data-archer-picker]').click();
        const picker = page.locator('#archer-picker');
        assert.equal(await picker.locator('input:checked').inputValue(), look);
        await page.keyboard.press('Escape');
        await picker.waitFor({ state: 'detached' });
        await page.screenshot({ path: prefix + '-home.png' });
        await verifyRaid(page, look, mobile, prefix);
        await page.screenshot({ path: prefix + '-raid.png' });
        assert.deepEqual(errors, []);
        console.log(prefix, 'selection, reload, raid, soul and checkpoint passed');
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
    for (const look of looks) {
        for (const mobile of [true, false]) await checkLook(browser, look, mobile);
    }
} finally {
    await browser?.close();
    await relay.close();
}

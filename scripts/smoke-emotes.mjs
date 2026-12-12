// node scripts/smoke-emotes.mjs — two independent Chrome profiles, actual local relay.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium } from 'playwright';
import { startLocalRelay } from '../server/local.js';
import { DEFAULT_EMOTES } from '../src/vendor/gamekit/emotes.js';

const relay = await startLocalRelay({ port: 0 });
const query = new URLSearchParams({ debug: 1, relay: relay.url + '/health' });
const controls = '#raid-emotes .gk-emotes';
const toggle = controls + ' [data-emotes=toggle]';
const mute = controls + ' [data-emotes=mute]';
const errors = [];
let browser;
const timeout = setTimeout(() => {
    console.error('Emote smoke timed out');
    void browser?.close();
}, 60000);

async function prepare(touch) {
    const page = await browser.newPage({
        hasTouch: touch,
        viewport: touch ? { width: 390, height: 844 } : { width: 1100, height: 700 },
    });
    page.setDefaultTimeout(18000);
    page.on('pageerror', (error) => errors.push(error.stack || error.message));
    const received = [];
    page.on('websocket', (socket) =>
        socket.on('framereceived', ({ payload }) => {
            if (typeof payload !== 'string' || !payload.startsWith('{')) return;
            const message = JSON.parse(payload);
            if (message.type === 'emote') received.push([message.senderId, message.packet[3]]);
        }),
    );
    for (const icon of ['/favicon.ico', '/pwa/icon-192.png'])
        await page.route(relay.url + icon, (route) =>
            route.fulfill({ path: join(import.meta.dirname, '../pwa/icon-192.png') }),
        );
    await page.goto(relay.url + '/?' + query);
    await page.locator('.main-play').waitFor();
    return { page, received, cdp: touch ? await page.context().newCDPSession(page) : null };
}

async function enter(client, count) {
    const { page } = client;
    await page.locator('.main-play').click();
    await page.waitForFunction((count) => {
        const net = window.__soulmoriOnline;
        if (!net?.ready) return false;
        const cp = net.checkpoint();
        return cp.players.length === count && cp.players.some((p) => p.id === net.playerId);
    }, count);
    client.id = await page.evaluate(() => window.__soulmoriOnline.playerId);
    await page.locator(toggle).waitFor();
    assert.equal(await page.locator(mute).isVisible(), false, 'GameKit mute should be hidden');
    const choices = await page.locator(controls + ' button[data-emote]').evaluateAll((nodes) =>
        nodes.map((node) => ({
            id: Number(node.dataset.emote),
            label: node.getAttribute('aria-label'),
            icon: node.textContent,
        })),
    );
    assert.deepEqual(choices, DEFAULT_EMOTES);
    // Observe the actual add/remove times, independently of Playwright scheduling.
    client.trace = await page.evaluateHandle(() => {
        const events = [];
        const observer = new MutationObserver((records) => {
            for (const record of records) {
                if (record.type === 'attributes') {
                    if (['dashing', 'cooldown'].includes(record.target.dataset.dash))
                        events.push({ type: 'dash' });
                    continue;
                }
                for (const type of ['added', 'removed']) {
                    for (const node of record[type + 'Nodes']) {
                        if (!node.classList?.contains('gk-emote-bubble')) continue;
                        events.push({
                            type,
                            id: node.dataset.emote,
                            owner: record.target.dataset.playerId,
                            time: performance.now(),
                        });
                    }
                }
            }
        });
        observer.observe(document.body, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ['data-dash'],
        });
        return events;
    });
}

async function center(locator) {
    const box = await locator.boundingBox();
    assert.ok(box, 'Expected a visible input');
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

async function wheel({ page, cdp }, id, preview = false) {
    const button = page.locator(toggle);
    await page.locator(toggle + ':enabled').waitFor({ timeout: 3000 });
    const start = await center(button);
    const touch = (type, p) =>
        cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p ? [p] : [] });
    if (cdp) await touch('touchStart', start);
    else {
        await page.mouse.move(start.x, start.y);
        await page.mouse.down();
    }
    const item = page.locator(controls + ' button[data-emote="' + id + '"]');
    await item.waitFor({ timeout: 1500 });
    const end = await center(item);
    if (cdp) await touch('touchMove', end);
    else await page.mouse.move(end.x, end.y, { steps: 3 });
    assert.equal(await item.getAttribute('data-selected'), 'true');
    if (preview)
        await page.screenshot({
            style: '#debug-stats{visibility:hidden}',
            path: join(tmpdir(), 'soulmori-emote-wheel.png'),
        });
    if (cdp) await touch('touchEnd');
    else await page.mouse.up();
    assert.equal(await button.getAttribute('aria-expanded'), 'false');
}

async function setPeerEmotes(page, show) {
    const panel = page.locator('#raid-settings');
    await page.locator('#raid-settings-toggle').tap();
    await panel.waitFor({ state: 'visible' });
    const display = panel.locator('#raid-emote-display');
    assert.equal(await display.getAttribute('aria-pressed'), String(!show));
    await display.tap();
    assert.equal(await display.getAttribute('aria-pressed'), String(show));
    assert.equal(
        await page.evaluate(() => localStorage.getItem('soulmori:emotes:muted')),
        show ? '0' : '1',
    );
    if (!show) {
        assert.equal(await page.locator('.gk-emote-bubble').count(), 0);
        await page.screenshot({
            style: '#debug-stats{visibility:hidden}',
            path: join(tmpdir(), 'soulmori-emote-settings.png'),
        });
    }
    await panel.locator('#raid-settings-close').tap();
    await panel.waitFor({ state: 'hidden' });
}

async function keyboard({ page }, cancel) {
    const button = page.locator(toggle);
    await page.locator(toggle + ':enabled').waitFor({ timeout: 3000 });
    await button.focus();
    await page.keyboard.press('Enter');
    assert.equal(await button.getAttribute('aria-expanded'), 'true');
    await page.keyboard.press('Tab');
    assert.equal(await page.locator(controls + ' button:focus').getAttribute('data-emote'), '2');
    await page.keyboard.press(cancel ? 'Escape' : 'Enter');
    assert.equal(await button.getAttribute('aria-expanded'), 'false');
}

async function visible(viewer, sender, id) {
    const owner = viewer === sender ? 'mine' : 'ally';
    const anchor =
        '.raid-emote-anchor[data-player-id="' + sender.id + '"][data-owner="' + owner + '"]';
    const bubble = viewer.page.locator(anchor + ' .gk-emote-bubble[data-emote="' + id + '"]');
    await bubble.waitFor({ timeout: 2000 });
    const item = DEFAULT_EMOTES.find((item) => item.id === id);
    assert.equal(await bubble.getAttribute('aria-label'), item.label);
    assert.equal(await bubble.textContent(), item.icon);
    assert.equal(await viewer.page.locator(anchor + ' .gk-emote-bubble').count(), 1);
}

async function checkDuration(viewer, sender, id) {
    const times = await viewer.trace.evaluate(
        (events, { id, owner }) => events.filter((e) => e.owner === owner && e.id === String(id)),
        { owner: sender.id, id },
    );
    assert.deepEqual(
        times.map((e) => e.type),
        ['added', 'removed'],
        'Bubble should appear once and expire',
    );
    const duration = times[1].time - times[0].time;
    assert.ok(duration >= 1400 && duration <= 2000, 'Unexpected bubble duration ' + duration);
    return Math.round(duration);
}

try {
    browser = await chromium.launch({
        channel: 'chrome',
        args: [
            '--use-angle=d3d11',
            '--enable-gpu',
            '--ignore-gpu-blocklist',
            '--disable-background-timer-throttling',
            '--disable-renderer-backgrounding',
        ],
    });
    const [a, b] = await Promise.all([prepare(false), prepare(true)]);
    await enter(a, 1);
    await a.page.waitForFunction(() => window.__soulmoriOnline.checkpoint().simTick >= 30);
    await enter(b, 2);
    assert.notEqual(a.id, b.id);
    await a.page.waitForFunction(
        (id) => window.__soulmoriOnline.checkpoint().players.some((p) => p.id === id),
        b.id,
    );
    const gpu = await a.page.evaluate(() => {
        const gl = document.createElement('canvas').getContext('webgl2');
        return gl.getParameter(
            gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL,
        );
    });
    assert.doesNotMatch(gpu, /swiftshader|llvmpipe/i);
    console.log(browser.version(), gpu);
    const both = (sender, id) => Promise.all([a, b].map((viewer) => visible(viewer, sender, id)));
    await keyboard(a, true);
    await b.page.locator(toggle).tap();
    assert.equal(await b.page.locator(toggle).getAttribute('aria-expanded'), 'false');
    for (const client of [a, b])
        assert.deepEqual(await client.trace.jsonValue(), [], 'Cancel dispatched input');

    await wheel(a, 1);
    await both(a, 1);
    await wheel(b, 3, true);
    await both(b, 3);
    await b.page.screenshot({
        style: '#debug-stats{visibility:hidden}',
        path: join(tmpdir(), 'soulmori-emote-bubbles.png'),
    });
    for (const viewer of [a, b])
        await viewer.page
            .locator('.gk-emote-bubble')
            .first()
            .waitFor({ state: 'detached', timeout: 3000 });
    console.log(
        'Local and remote bubble lifetimes (ms)',
        await Promise.all([
            checkDuration(a, a, 1),
            checkDuration(b, a, 1),
            checkDuration(a, b, 3),
            checkDuration(b, b, 3),
        ]),
    );

    await keyboard(a, false);
    await both(a, 2);
    await setPeerEmotes(b.page, false);
    await wheel(a, 4);
    await visible(a, a, 4);
    await wheel(b, 5);
    await both(b, 5);
    assert.ok(
        b.received.some(([sender, id]) => sender === a.id && id === 4),
        'Muted reaction never reached the receiver',
    );
    assert.equal(
        await b.trace.evaluate((events) => events.some((e) => e.id === '4')),
        false,
        'Muted reaction rendered',
    );
    await setPeerEmotes(b.page, true);
    await wheel(a, 1);
    await both(a, 1);
    assert.deepEqual(a.received, [
        [b.id, 3],
        [b.id, 5],
    ]);
    assert.deepEqual(b.received, [
        [a.id, 1],
        [a.id, 2],
        [a.id, 4],
        [a.id, 1],
    ]);
    for (const client of [a, b])
        assert.equal(
            await client.trace.evaluate((events) => events.some((e) => e.type === 'dash')),
            false,
            'Reaction triggered a dash',
        );

    // A deliberate touch dash must still reach both simulations after the wheel.
    await b.page.locator('#dash-button[aria-disabled=false]').waitFor();
    await b.page.locator('#dash-button').tap();
    await Promise.all(
        [a, b].map(({ page }) =>
            page.waitForFunction(
                (id) => {
                    const cp = window.__soulmoriOnline.checkpoint();
                    const unitId = cp.players.find((p) => p.id === id).unitId;
                    return cp.units.find((u) => u.id === unitId).fields.dashCooldown > 0;
                },
                b.id,
                { timeout: 2500 },
            ),
        ),
    );
    assert.deepEqual(errors, []);
    console.log(
        'Emotes passed: late join, mouse/touch, cancel, keyboard, mute, expiry, dash isolation.',
    );
} finally {
    clearTimeout(timeout);
    await browser?.close();
    await relay.close();
}

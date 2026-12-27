import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { startLocalRelay } from '../server/local.js';
import { soulmoriPeer } from './qa-multiplayer-peer.mjs';

const relay = 'http://127.0.0.1:8791';
const site = await startLocalRelay({ port: 0 });
const browser = await chromium.launch({
    executablePath: process.env.PWA_CHROMIUM_EXECUTABLE || undefined,
    args: [
        '--use-angle=swiftshader',
        '--enable-unsafe-swiftshader',
        '--allow-loopback-in-peer-connection',
        '--disable-features=WebRtcHideLocalIpsWithMdns',
    ],
});
const timeout = 45_000;

function raidTicket(page) {
    return page.evaluate(() => {
        const id = location.hash.match(/^#\/raid\/(\d+)$/u)?.[1];
        const key = 'soulmori-raid-session:' + id;
        return { id, key, ...JSON.parse(sessionStorage.getItem(key)) };
    });
}

async function verifyAbandon(page, requests, first) {
    const action = page.getByRole('button', { name: '레이드 포기하고 나가기', exact: true });
    const retry = page.getByRole('button', { name: '같은 레이드 다시 연결', exact: true });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await action.waitFor({ timeout });
    assert.deepEqual(await raidTicket(page), first, 'Failure must not drop or rotate the ticket');

    const retryFrom = requests.length;
    await Promise.all([page.waitForEvent('framenavigated', { timeout }), retry.click()]);
    await action.waitFor({ timeout });
    const attempts = requests.slice(retryFrom);
    assert.ok(attempts.length > 0, 'Manual retry must contact the room');
    assert.ok(
        attempts.every(
            (url) =>
                url.searchParams.get('channel') === first.channel &&
                url.searchParams.get('ticket') === first.ticket,
        ),
        'Manual retry must request only the same browser room and ticket',
    );

    const abandonFrom = requests.length;
    await action.click();
    await page.locator('.main-play').waitFor({ timeout });
    assert.equal(new URL(page.url()).hash, '#/');
    assert.equal(await page.evaluate((key) => sessionStorage.getItem(key), first.key), null);
    assert.equal(requests.length, abandonFrom, 'Abandon must not join another room automatically');
}

try {
    const context = await browser.newContext({
        viewport: { width: 430, height: 530 },
        serviceWorkers: 'block',
    });
    await context.route(
        (url) => ['http:', 'https:'].includes(url.protocol) && url.hostname !== '127.0.0.1',
        (route) => route.abort('blockedbyclient'),
    );
    const page = await context.newPage();
    const requests = [];
    page.on('websocket', (socket) => {
        const url = new URL(socket.url());
        if (url.pathname === '/multiplayer') requests.push(url);
    });
    const peer = soulmoriPeer({ page, label: 'Solo Mesh', origin: site.url, relay });
    await peer.open();
    const tickets = [];
    // More abandonments than the configured channel count. Old rooms cannot accumulate.
    for (let round = 0; round < 3; round++) {
        const first = await raidTicket(page);
        assert.match(first.channel, /^mesh-/u);
        assert.ok(first.ticket);
        assert.ok(
            tickets.every((ticket) => ticket !== first.ticket),
            'Fresh entry reused a ticket',
        );
        tickets.push(first.ticket);
        const tick = await peer.currentTick();
        const frame = await page.evaluate(() => window.__soulmoriMotion().renderFrame);
        try {
            await page.waitForFunction(
                ([confirmed, rendered]) =>
                    window.__soulmoriWorkerView?.confirmedTick > confirmed &&
                    window.__soulmoriMotion().renderFrame > rendered + 1,
                [tick, frame],
                { timeout, polling: 100 },
            );
        } catch (error) {
            // A broken render callback must report its actual page error, not just a stalled clock.
            await peer.checkErrors();
            throw error;
        }
        await verifyAbandon(page, requests, first);
        await page.locator('.main-play').click({ timeout });
        await page.waitForFunction(
            () => window.__soulmoriWorkerView?.ready && window.__soulmoriWorkerView.player,
            null,
            { timeout, polling: 100 },
        );
        console.log(
            'Abrupt reload, same-ticket retry, explicit abandon, fresh Mesh raid:',
            round + 1,
        );
    }
    assert.ok(!tickets.includes((await raidTicket(page)).ticket));
    await peer.checkErrors();
    await context.close();
} finally {
    await browser.close();
    await site.close();
}

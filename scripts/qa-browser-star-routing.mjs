import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { startLocalRelay } from '../server/local.js';
import { soulmoriPeer } from './qa-multiplayer-peer.mjs';

const site = await startLocalRelay({ port: 0 });
const browser = await chromium.launch({
    args: [
        '--use-angle=swiftshader',
        '--enable-unsafe-swiftshader',
        '--allow-loopback-in-peer-connection',
        '--disable-features=WebRtcHideLocalIpsWithMdns',
    ],
});
const relay = 'http://127.0.0.1:8791';

async function join(label, { detectRelease = false, impair = false, star = false } = {}) {
    const context = await browser.newContext({
        viewport: { width: 430, height: 530 },
        serviceWorkers: 'block',
    });
    await context.route(
        (url) => ['http:', 'https:'].includes(url.protocol) && url.hostname !== '127.0.0.1',
        (route) => route.abort('blockedbyclient'),
    );
    if (detectRelease) {
        // Observe this private cancellation only in the owned local game fixture.
        await context.route('**/src/raid/relay/browser-raid-relay.js', async (route) => {
            const response = await route.fetch();
            const source = await response.text();
            // Observe successful releases on the actual browser room owner; do not
            // rewrite its guard or reach into the private per-room GameKit state.
            await route.fulfill({
                response,
                body:
                    source +
                    `
const release = BrowserRaidRelay.prototype.cancelReservation;
BrowserRaidRelay.prototype.cancelReservation = function(ticket) {
    const released = release.call(this, ticket);
    if (released) globalThis.__qaReleasedBrowserReservations =
        (globalThis.__qaReleasedBrowserReservations ?? 0) + 1;
    return released;
};
`,
            });
        });
    }
    if (impair) {
        await context.addInitScript(() => {
            globalThis.WebSocket = class FreezeFreshEdge extends WebSocket {
                constructor(...args) {
                    super(...args);
                    this.addEventListener('message', ({ data }) => {
                        if (typeof data !== 'string') return;
                        const message = JSON.parse(data);
                        if (message.type !== 'raid-star-edge') return;
                        // Only this QA guest sees the server's documented lifecycle event.
                        // Let the original edge handler run first, before any link is admitted.
                        setTimeout(() => {
                            globalThis.__qaFrozenFreshEdges =
                                (globalThis.__qaFrozenFreshEdges ?? 0) + 1;
                            this.dispatchEvent(
                                new MessageEvent('message', {
                                    data: JSON.stringify({
                                        type: 'raid-star-frozen',
                                        epoch: message.epoch,
                                    }),
                                }),
                            );
                        }, 0);
                    });
                }
            };
        });
    }
    const page = await context.newPage();
    const sockets = [];
    page.on('websocket', (ws) => {
        const url = new URL(ws.url());
        if (!url.pathname.endsWith('/multiplayer')) return;
        const lane = {
            mode: url.searchParams.get('browserStar'),
            resume: url.searchParams.has('ticket'),
            types: [],
            channel: null,
        };
        sockets.push(lane);
        ws.on('framereceived', ({ payload }) => {
            if (typeof payload !== 'string') return;
            try {
                const value = JSON.parse(payload);
                lane.types.push(value.type);
                if (value.type === 'welcome') lane.channel = value.channel;
            } catch {
                // Unrecognized payload need not become a state change.
            }
        });
    });
    const peer = soulmoriPeer({
        page,
        label,
        origin: site.url,
        relay,
        networkOnly: true,
        browserStarPreview: star,
    });
    await peer.open();
    assert.equal(new URL(page.url()).searchParams.has('browserStar'), star);
    return { page, peer, sockets };
}

try {
    const host = await join('Default Mesh host', { detectRelease: true });
    const star = await join('Explicit Star host', { detectRelease: true, star: true });
    const guest = await join('Default healthy RTC guest');
    assert.ok(host.sockets[0].types.includes('raid-star-start-granted'));
    assert.ok(guest.sockets[0].types.includes('raid-star-edge-open'));
    const id = await guest.peer.seat();
    const before = await guest.peer.currentTick();
    const third = await join('Fresh RTC-impaired guest', { impair: true });
    assert.equal(await third.page.evaluate(() => globalThis.__qaFrozenFreshEdges), 2);
    assert.deepEqual(
        third.sockets.map(({ mode, resume }) => [mode, resume]),
        [
            ['mesh', false],
            ['prefer', false],
            ['wss', false],
        ],
    );
    assert.ok(third.sockets[0].types.includes('raid-star-edge'));
    assert.ok(third.sockets[1].types.includes('raid-star-edge'));
    assert.ok(third.sockets[2].types.includes('welcome'));
    assert.ok(third.sockets[2].channel?.startsWith('raid-'));
    await Promise.all(
        [host, star].map(({ page }) =>
            page.waitForFunction(() => globalThis.__qaReleasedBrowserReservations === 1, null, {
                timeout: 5000,
            }),
        ),
    );
    assert.equal(await guest.peer.seat(), id);
    assert.equal(guest.sockets.length, 1);
    assert.ok((await guest.peer.currentTick()) > before);
    assert.ok((await guest.peer.move()) > 0);
    assert.ok((await third.peer.move()) > 0);
    await guest.page.reload({ waitUntil: 'domcontentloaded' });
    for (let n = 0; n < 40 && guest.sockets.length < 2; n++)
        await new Promise((resolve) => setTimeout(resolve, 100));
    assert.ok(guest.sockets.length >= 2);
    await new Promise((resolve) => setTimeout(resolve, 1400));
    assert.ok(
        guest.sockets.slice(1).every(({ mode, resume }) => mode === 'mesh' && resume),
        'An admitted RTC ticket crossed into a fresh or WSS route',
    );
    console.log(
        JSON.stringify({
            defaultMeshWithHealthyGuest: true,
            explicitStarHost: true,
            injectedFreshOwnerFreezeFallback: ['mesh', 'prefer', 'wss'],
            rejectedReservationsReleased: 2,
            originalRtcRoomContinued: true,
            existingTicketStayedScoped: true,
        }),
    );
} finally {
    await browser.close();
    await site.close();
}

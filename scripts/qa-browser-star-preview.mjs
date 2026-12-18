import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { startLocalRelay } from '../server/local.js';
import { soulmoriPeer } from './qa-multiplayer-peer.mjs';

const relay = 'http://127.0.0.1:8791';
const site = await startLocalRelay({ port: 0 });
const browser = await chromium.launch({
    args: [
        '--use-angle=swiftshader',
        '--enable-unsafe-swiftshader',
        '--disable-renderer-backgrounding',
        '--disable-background-timer-throttling',
        '--disable-backgrounding-occluded-windows',
        '--allow-loopback-in-peer-connection',
        '--disable-features=WebRtcHideLocalIpsWithMdns',
    ],
});
try {
    const peers = [];
    for (const label of ['host', 'guest-a', 'guest-b']) {
        const context = await browser.newContext({
            viewport: { width: 430, height: 530 },
            serviceWorkers: 'block',
        });
        await context.route(
            (url) => ['http:', 'https:'].includes(url.protocol) && url.hostname !== '127.0.0.1',
            (route) => route.abort('blockedbyclient'),
        );
        const page = await context.newPage();
        const routes = [];
        page.on('websocket', (ws) => {
            if (!ws.url().includes('browserStar=preview')) return;
            ws.on('framereceived', ({ payload }) => {
                if (typeof payload !== 'string') return;
                try {
                    const { type } = JSON.parse(payload);
                    if (typeof type === 'string') routes.push(type);
                } catch {
                    // Binary game traffic is not part of the control trace.
                }
            });
        });
        const peer = soulmoriPeer({
            page,
            label,
            origin: site.url,
            relay,
            networkOnly: true,
            browserStarPreview: true,
        });
        await peer.open();
        peers.push({ peer, context, routes });
        console.log(JSON.stringify({ step: 'joined', label, routes }));
    }
    const [host, a, b] = peers;
    assert.ok(host.routes.includes('raid-star-start-granted'));
    assert.ok(a.routes.includes('raid-star-edge-open'));
    assert.ok(b.routes.includes('raid-star-edge-open'));
    const seats = await Promise.all(peers.map(({ peer }) => peer.seat()));
    await Promise.all(peers.map(({ peer }) => peer.waitForRoster(seats)));
    const moved = await a.peer.move();
    assert.ok(moved > 0, 'RTC guest movement was not applied');
    await b.context.close();
    const before = await host.peer.currentTick();
    await new Promise((resolve) => setTimeout(resolve, 350));
    assert.ok((await host.peer.currentTick()) > before, 'Host stopped when RTC guest left');
    await Promise.all([host.peer.checkErrors(), a.peer.checkErrors()]);
    console.log(
        JSON.stringify({
            participants: 3,
            distinctSeats: new Set(seats).size,
            moved,
            continuedAfterGuestExit: true,
        }),
    );
} finally {
    await browser.close();
    await site.close();
}

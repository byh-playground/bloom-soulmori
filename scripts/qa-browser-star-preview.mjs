import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { startLocalRelay } from '../server/local.js';
import { soulmoriPeer } from './qa-multiplayer-peer.mjs';

function canonical(value) {
    if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
    if (value && typeof value === 'object')
        return (
            '{' +
            Object.keys(value)
                .sort()
                .map((key) => JSON.stringify(key) + ':' + canonical(value[key]))
                .join(',') +
            '}'
        );
    return JSON.stringify(value);
}

async function commonHash(peers) {
    for (let i = 0; i < 4; i++) {
        const tick =
            Math.max(...(await Promise.all(peers.map(({ peer }) => peer.currentTick())))) +
            24 +
            i * 8;
        const rows = await Promise.all(peers.map(({ peer }) => peer.capture(tick)));
        if (rows.some((row) => row?.tick !== tick || !row.state)) continue;
        const hashes = rows.map((row) =>
            createHash('sha256').update(canonical(row.state)).digest('hex'),
        );
        assert.equal(new Set(hashes).size, 1, 'Confirmed game state differs at tick ' + tick);
        return { tick, hash: hashes[0] };
    }
    throw Error('Could not capture one common confirmed game tick');
}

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
        const entryUrls = [];
        const frozen = [];
        page.on('websocket', (ws) => {
            if (!ws.url().includes('browserStar=prefer')) return;
            entryUrls.push(new URL(ws.url()));
            ws.on('framereceived', ({ payload }) => {
                if (typeof payload !== 'string') return;
                try {
                    const { type, mirroredThrough } = JSON.parse(payload);
                    if (type === 'raid-star-frozen') frozen.push(mirroredThrough);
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
        peers.push({ peer, page, context, routes, entryUrls, frozen });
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
    const agreed = await commonHash(peers);
    await b.context.close();
    const before = await host.peer.currentTick();
    await new Promise((resolve) => setTimeout(resolve, 350));
    assert.ok((await host.peer.currentTick()) > before, 'Host stopped when RTC guest left');
    await Promise.all([host.peer.checkErrors(), a.peer.checkErrors()]);
    await host.context.close();
    await a.page.waitForFunction(() => !window.__soulmoriWorkerView?.ready, null, {
        timeout: 5000,
    });
    await new Promise((resolve) => setTimeout(resolve, 1100));
    assert.equal(
        a.entryUrls.filter((url) => !url.searchParams.has('ticket')).length,
        1,
        'An unproven live boundary must not silently start a fresh room',
    );
    assert.ok(
        a.entryUrls.some((url) => url.searchParams.has('ticket')),
        'Guest did not request its original seat',
    );
    const mirroredThrough = a.frozen.at(-1);
    assert.ok(
        Number.isSafeInteger(mirroredThrough) && mirroredThrough >= agreed.tick,
        'Browser host did not leave a usable RAM mirror anchor: ' +
            JSON.stringify({ agreed, frozen: a.frozen, routes: a.routes }),
    );
    console.log(
        JSON.stringify({
            ownerLossFailsClosed: true,
            mirroredThrough,
            agreed,
            participants: 3,
            distinctSeats: new Set(seats).size,
            moved,
            continuedAfterGuestExit: true,
        }),
    );
    const legacyContext = await browser.newContext({ serviceWorkers: 'block' });
    await legacyContext.addInitScript(() => {
        globalThis.RTCPeerConnection = undefined;
    });
    const legacyPage = await legacyContext.newPage();
    const fallbackFrames = [];
    legacyPage.on('websocket', (ws) =>
        ws.on('framereceived', ({ payload }) => {
            if (typeof payload !== 'string') return;
            try {
                fallbackFrames.push(JSON.parse(payload).type);
            } catch {}
        }),
    );
    const legacy = soulmoriPeer({
        page: legacyPage,
        label: 'WSS fallback',
        origin: site.url,
        relay,
        networkOnly: true,
    });
    await legacy.open();
    assert.equal(fallbackFrames.includes('raid-star-offer'), false);
    assert.ok(fallbackFrames.includes('welcome'));
    assert.equal(fallbackFrames.includes('raid-star-start-granted'), false);
    const fallbackMoved = await legacy.move();
    assert.ok(fallbackMoved > 0);
    console.log(JSON.stringify({ noRtcCapability: 'wss', fallbackMoved }));
    const blockedContext = await browser.newContext({ serviceWorkers: 'block' });
    await blockedContext.addInitScript(() => {
        globalThis.WebSocket = class BlockedBrowserStart extends WebSocket {
            send(data) {
                if (typeof data === 'string' && data.includes('"type":"raid-star-ready"')) {
                    globalThis.__qaRejectedBrowserStart = true;
                    return;
                }
                return super.send(data);
            }
        };
    });
    const blockedPage = await blockedContext.newPage();
    const blockedFrames = [];
    blockedPage.on('websocket', (ws) =>
        ws.on('framereceived', ({ payload }) => {
            if (typeof payload !== 'string') return;
            try {
                blockedFrames.push(JSON.parse(payload).type);
            } catch {}
        }),
    );
    const prestart = soulmoriPeer({
        page: blockedPage,
        label: 'Blocked first owner negotiation',
        origin: site.url,
        relay,
        networkOnly: true,
        browserStarPreview: true,
    });
    await prestart.open();
    assert.equal(await blockedPage.evaluate(() => globalThis.__qaRejectedBrowserStart), true);
    assert.ok(blockedFrames.includes('raid-star-offer') && blockedFrames.includes('welcome'));
    assert.equal(blockedFrames.includes('raid-star-start-granted'), false);
    const negotiationFallbackMoved = await prestart.move();
    assert.ok(negotiationFallbackMoved > 0);
    console.log(
        JSON.stringify({ preStartNegotiationFallback: 'wss', movement: negotiationFallbackMoved }),
    );

    const defaultPage = await browser.newPage();
    const defaultRoutes = [];
    defaultPage.on('websocket', (ws) => {
        if (!ws.url().includes('/multiplayer')) return;
        assert.equal(new URL(ws.url()).searchParams.has('browserStar'), false);
        ws.on('framereceived', ({ payload }) => {
            if (typeof payload !== 'string') return;
            try {
                defaultRoutes.push(JSON.parse(payload).type);
            } catch {}
        });
    });
    const fallbackDefault = soulmoriPeer({
        page: defaultPage,
        label: 'Explicit WSS escape',
        browserStarEscape: true,
        origin: site.url,
        relay,
        networkOnly: true,
    });
    await fallbackDefault.open();
    assert.ok(defaultRoutes.includes('welcome'));
    assert.ok(defaultRoutes.includes('start'));
    assert.equal(
        defaultRoutes.some((type) => type?.startsWith('raid-star-')),
        false,
    );
    const defaultMoved = await fallbackDefault.move();
    assert.ok(defaultMoved > 0);
    console.log(JSON.stringify({ explicitEscape: 'wss', movement: defaultMoved }));
} finally {
    await browser.close();
    await site.close();
}

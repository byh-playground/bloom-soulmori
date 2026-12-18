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
const CLOCK_PROOF = process.env.SOULMORI_QA_MESH_CLOCK === '1';
const ASYMMETRIC_CLOCK = process.env.SOULMORI_QA_MESH_ASYMMETRIC === '1';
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

async function join(label, meshPreview = true, repairVictim = false) {
    const context = await browser.newContext({
        viewport: { width: 430, height: 530 },
        serviceWorkers: 'block',
    });
    await context.route(
        (url) => ['http:', 'https:'].includes(url.protocol) && url.hostname !== '127.0.0.1',
        (route) => route.abort('blockedbyclient'),
    );
    if (CLOCK_PROOF && ASYMMETRIC_CLOCK && meshPreview) {
        const profile = label.endsWith('guest A')
            ? { offset: 7000, scale: 1.004, up: 7, down: 23 }
            : label.endsWith('guest B')
              ? { offset: 13000, scale: 0.996, up: 23, down: 7 }
              : { offset: 1000, scale: 1.001, up: 0, down: 0 };
        // Real, distinct browser Worker contexts with deliberately different local monotonic origins/rates.
        await context.route('**/src/raid/raid-worker-runtime.js', async (route) => {
            const response = await route.fetch();
            const body = await response.text();
            await route.fulfill({
                response,
                body:
                    `
                const qaNativeNow = performance.now.bind(performance);
                Object.defineProperty(performance, 'now', {
                    value: () => ${profile.offset} + qaNativeNow() * ${profile.scale},
                    configurable: true,
                });
                ` + body,
            });
        });
        if (profile.up || profile.down)
            await context.route('**/src/raid/relay/mesh-preview-socket.js', async (route) => {
                const response = await route.fetch();
                const source = await response.text();
                const sendFrame = 'return this.#socket.send(data);';
                const receiveFrame =
                    "socket.addEventListener('message', ({ data }) => this.#receive(data));";
                const writeControl = 'this.#socket.send(JSON.stringify(packet));';
                assert.ok(
                    source.includes(sendFrame) &&
                        source.includes(receiveFrame) &&
                        source.includes(writeControl),
                );
                await route.fulfill({
                    response,
                    body: source
                        .replace(
                            sendFrame,
                            `return setTimeout(() => {
                    if (this.#socket.readyState === 1) this.#socket.send(data);
                }, ${profile.up});`,
                        )
                        .replace(
                            receiveFrame,
                            `socket.addEventListener('message', ({ data }) =>
                    setTimeout(() => this.#receive(data), ${profile.down}));`,
                        )
                        .replace(writeControl, 'this.send(JSON.stringify(packet));'),
                });
            });
    }
    if (repairVictim) {
        await context.route('**/src/raid/relay/mesh-preview-socket.js', async (route) => {
            const response = await route.fetch();
            const text = await response.text();
            const direct = 'if (direct) {';
            const exact = 'this.#meshControl(JSON.parse(data));';
            assert.ok(text.includes(direct) && text.includes(exact));
            await route.fulfill({
                response,
                body: text
                    .replace(
                        direct,
                        direct +
                            `
                if (globalThis.__qaLoseOneMeshDirect) {
                    globalThis.__qaLoseOneMeshDirect = false;
                    globalThis.__qaMeshDirectDropped = (globalThis.__qaMeshDirectDropped ?? 0) + 1;
                    return;
                }
            `,
                    )
                    .replace(
                        exact,
                        `
                const packet = JSON.parse(data);
                if (packet.type === 'raid-mesh-exact' && globalThis.__qaMeshDirectDropped && !globalThis.__qaMeshExactBuffered) {
                    globalThis.__qaMeshExactBuffered = true;
                    setTimeout(() => {
                        this.#meshControl(packet);
                        globalThis.__qaMeshExactDelivered = true;
                    }, 420);
                } else this.#meshControl(packet);
            `,
                    ),
            });
        });
        await context.route('**/src/raid/relay/mesh-preview-fleet.js', async (route) => {
            const response = await route.fetch();
            const source = await response.text();
            const direct = 'if (payload) this.#receiveDirect(vertex.binding, payload);';
            assert.ok(source.includes(direct));
            await route.fulfill({
                response,
                body: source.replace(
                    direct,
                    `
                if (payload && globalThis.__qaLoseOneMeshDirect) {
                    globalThis.__qaLoseOneMeshDirect = false;
                    globalThis.__qaMeshDirectDropped = (globalThis.__qaMeshDirectDropped ?? 0) + 1;
                    return;
                }
                ` + direct,
                ),
            });
        });
    }
    await context.addInitScript(() => {
        const counts = { direct: 0, manifest: 0, provisionalStarFrames: 0 };
        globalThis.__meshQAChannels = counts;
        const native = RTCDataChannel.prototype.addEventListener;
        const bound = new WeakSet();
        RTCDataChannel.prototype.addEventListener = function (kind, listener, options) {
            if (kind === 'message' && !bound.has(this)) {
                bound.add(this);
                native.call(this, 'message', ({ data }) => {
                    if (!(data instanceof ArrayBuffer)) return;
                    const bytes = new Uint8Array(data);
                    if (bytes[0] !== 2 || bytes.length < 6) return; // RtcRelaySocket binary envelope.
                    if (bytes[5] === 250) counts.direct++;
                    if (bytes[5] === 251) counts.manifest++;
                    if (bytes[5] === 252 || bytes[5] === 253) counts.provisionalStarFrames++;
                });
            }
            return native.call(this, kind, listener, options);
        };
    });
    const page = await context.newPage();
    const routes = [];
    const channelEvents = [];
    page.on('websocket', (ws) => {
        if (!ws.url().includes('/multiplayer')) return;
        routes.push(new URL(ws.url()));
        ws.on('framereceived', ({ payload }) => {
            if (typeof payload !== 'string') return;
            try {
                const message = JSON.parse(payload);
                channelEvents.push({
                    type: message.type,
                    roomId: message.roomId,
                    channel: message.channel,
                });
            } catch {
                /* Not a control-plane JSON message. */
            }
        });
    });
    const peer = soulmoriPeer({
        page,
        label,
        origin: site.url,
        relay,
        networkOnly: true,
        meshPreview: meshPreview && !CLOCK_PROOF,
        browserStarPreview: !meshPreview,
    });
    await peer.open();
    console.log(
        JSON.stringify({
            step: 'joined',
            label,
            modes: routes.map((route) => route.searchParams.get('browserStar')),
            types: [...new Set(channelEvents.map(({ type }) => type))],
        }),
    );
    return { page, peer, context, routes, channelEvents };
}

try {
    const host = await join('Mesh normal Play host');
    const a = await join('Mesh normal Play guest A');
    const b = await join('Mesh normal Play guest B', true, !CLOCK_PROOF);
    const peers = [host, a, b];
    const seats = await Promise.all(peers.map(({ peer }) => peer.seat()));
    assert.equal(new Set(seats).size, 3);
    await Promise.all(peers.map(({ peer }) => peer.waitForRoster(seats)));
    for (const guest of [a, b]) {
        await guest.page.waitForFunction(() => globalThis.__meshQAChannels?.manifest >= 3, null, {
            timeout: 5000,
        });
        assert.ok(guest.channelEvents.some(({ type }) => type === 'raid-star-edge-open'));
    }
    await b.page.waitForFunction(() => globalThis.__meshQAChannels?.manifest >= 10, null, {
        timeout: 5000,
    });
    let advanced = false;
    for (let attempt = 0; attempt < 3; attempt++) {
        const start = await b.page.evaluate(() => globalThis.__meshQAChannels.direct);
        assert.ok((await a.peer.move()) > 0, 'Mesh guest movement never applied');
        try {
            await b.page.waitForFunction(
                (previous) => globalThis.__meshQAChannels.direct > previous,
                start,
                { timeout: 1100 },
            );
            advanced = true;
            break;
        } catch {
            /* A fresh RTC edge can still be negotiating. */
        }
    }
    assert.ok(advanced, 'Guest B received no direct-input frame from guest A');
    if (!CLOCK_PROOF) {
        await b.page.evaluate(() => {
            globalThis.__qaLoseOneMeshDirect = true;
        });
        const driveAfterLoss = a.peer.move();
        await b.page.waitForFunction(() => globalThis.__qaMeshExactBuffered, null, {
            timeout: 6000,
        });
        const frozen = await b.page.evaluate(() => window.__soulmoriWorkerView.confirmedTick);
        const healthyBefore = await a.page.evaluate(
            () => window.__soulmoriWorkerView.confirmedTick,
        );
        await a.page.waitForFunction(
            (tick) => window.__soulmoriWorkerView.confirmedTick >= tick + 2,
            healthyBefore,
            { timeout: 1400 },
        );
        assert.equal(
            await b.page.evaluate(() => window.__soulmoriWorkerView.confirmedTick),
            frozen,
            'Impaired guest must await its own exact proof while healthy client advances',
        );
        await b.page.waitForFunction(
            (tick) =>
                globalThis.__qaMeshExactDelivered &&
                window.__soulmoriWorkerView.confirmedTick >= tick + 2,
            frozen,
            { timeout: 5000 },
        );
        assert.equal(await b.page.evaluate(() => globalThis.__qaMeshDirectDropped), 1);
        assert.ok(await driveAfterLoss);
    }
    if (CLOCK_PROOF) {
        assert.ok(await host.peer.move(), 'Clock-adapted owner movement');
        assert.ok(await b.peer.move(), 'Clock-adapted second guest movement');
    }
    const agreed = await commonHash(peers);
    const provisionalFrames = await Promise.all(
        [a, b].map(({ page }) =>
            page.evaluate(() => globalThis.__meshQAChannels.provisionalStarFrames),
        ),
    );
    assert.deepEqual(
        provisionalFrames,
        [0, 0],
        'Mesh guests must not receive periodic Star provisional frames, including startup',
    );
    let clockProof = null;
    if (CLOCK_PROOF) {
        try {
            await Promise.all(
                peers.map(({ page }) =>
                    page.waitForFunction(
                        () => {
                            const view = window.__soulmoriWorkerView;
                            view?.requestAuthorityClock();
                            const proof = view?.authorityClock;
                            return (
                                proof?.usable && typeof proof.lastOffer?.requestedTick === 'number'
                            );
                        },
                        null,
                        { polling: 120, timeout: 7000 },
                    ),
                ),
            );
        } catch (error) {
            const observed = await Promise.all(
                peers.map(({ page }) =>
                    page.evaluate(() => ({
                        ready: window.__soulmoriWorkerView?.ready,
                        supportsProbe:
                            typeof window.__soulmoriWorkerView?.requestAuthorityClock ===
                            'function',
                        clock: window.__soulmoriWorkerView?.authorityClock,
                    })),
                ),
            );
            throw new Error('Actual clock proof remained incomplete: ' + JSON.stringify(observed), {
                cause: error,
            });
        }
        clockProof = await Promise.all(
            peers.map(({ page }) =>
                page.evaluate(() => window.__soulmoriWorkerView.authorityClock),
            ),
        );
    }
    assert.equal(
        new Set(
            peers.map(
                ({ channelEvents }) =>
                    channelEvents.find(({ type, roomId }) => type === 'raid-mesh-roster' && roomId)
                        ?.roomId,
            ),
        ).size,
        1,
    );
    assert.ok(
        peers.every(
            ({ routes }) =>
                routes.length === 1 &&
                routes[0].searchParams.get('browserStar') ===
                    (CLOCK_PROOF ? 'mesh' : 'mesh-preview'),
        ),
    );
    const normal = await join('Explicit browser Star', false);
    assert.equal(normal.routes[0].searchParams.get('browserStar'), 'prefer');
    assert.ok(!normal.channelEvents.some(({ type }) => type === 'raid-mesh-roster'));
    assert.ok(normal.channelEvents.some(({ type }) => type === 'raid-star-start-granted'));
    await Promise.all([...peers, normal].map(({ peer }) => peer.checkErrors()));
    console.log(
        JSON.stringify({
            actualPlay: true,
            defaultMeshWithoutQuery: CLOCK_PROOF,
            independentExplicitStar: true,
            directGuestToGuest: true,
            compactHostSeals: true,
            isolatedGuestExactRepair: !CLOCK_PROOF,
            healthyAdvancedWhileVictimWaited: !CLOCK_PROOF,
            normalHostProvisionalFrames: provisionalFrames,
            nativeAuthorityClock: CLOCK_PROOF,
            independentClockOffsetsAndSkew: CLOCK_PROOF && ASYMMETRIC_CLOCK,
            clockProof,
            sameRoomAndState: agreed,
            peers: 3,
            rendererMeasurement: false,
        }),
    );
} finally {
    await browser.close();
    await site.close();
}

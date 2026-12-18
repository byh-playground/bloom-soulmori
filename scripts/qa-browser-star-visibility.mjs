import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { startLocalRelay } from '../server/local.js';
import { REGION_SEAL_FRAME } from '../src/vendor/gamekit/multiplayer.js';
import { soulmoriPeer } from './qa-multiplayer-peer.mjs';

const exec = promisify(execFile);
const RELAY = 'http://127.0.0.1:8791';
const ARGS = [
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--allow-loopback-in-peer-connection',
    '--disable-features=WebRtcHideLocalIpsWithMdns',
];

function observeRtc(sealFrame) {
    const proto = RTCDataChannel.prototype;
    const add = proto.addEventListener;
    const send = proto.send;
    const observed = new WeakSet();
    const rows = [];
    globalThis.__qaRtcSealTraffic = rows;
    function record(data, kind) {
        if (!(data instanceof ArrayBuffer || ArrayBuffer.isView(data))) return;
        const bytes =
            data instanceof ArrayBuffer
                ? new Uint8Array(data)
                : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
        // RTC relay header (5) + one versioned, fixed-size GameKit seal (15).
        if (bytes.length !== 20 || bytes[0] !== 2 || bytes[5] !== sealFrame) return;
        const wire = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        if (wire.getUint32(1) !== 15) return;
        rows.push({ kind, to: wire.getUint32(14), at: performance.now() });
    }
    proto.send = function (data) {
        const value = send.call(this, data);
        record(data, 'send');
        return value;
    };
    proto.addEventListener = function (type, listener, options) {
        if (type === 'message' && !observed.has(this)) {
            observed.add(this);
            add.call(this, 'message', (event) => record(event.data, 'receive'));
        }
        return add.call(this, type, listener, options);
    };
}

function gaps(values) {
    const elapsed = values
        .slice(1)
        .map((time, i) => time - values[i])
        .sort((a, b) => a - b);
    return {
        count: values.length,
        p95Ms: elapsed.length ? Math.round(elapsed[Math.ceil(0.95 * elapsed.length) - 1]) : null,
        maxMs: elapsed.length ? Math.round(elapsed.at(-1)) : null,
    };
}

async function participant(origin, label) {
    const profile = await mkdtemp(join(tmpdir(), 'soulmori-visibility-'));
    const child = spawn(
        chromium.executablePath(),
        [
            ...ARGS,
            '--no-sandbox',
            '--no-first-run',
            '--no-default-browser-check',
            '--remote-debugging-port=0',
            '--user-data-dir=' + profile,
            '--window-size=560,670',
            label === 'visibility host' ? '--window-position=0,0' : '--window-position=620,0',
            'about:blank',
        ],
        { stdio: 'ignore' },
    );
    let browser;
    async function close() {
        await browser?.close().catch(() => null);
        if (child.exitCode === null && child.signalCode === null) {
            const exited = new Promise((resolve) => child.once('exit', resolve));
            child.kill();
            await Promise.race([exited, delay(2000)]);
        }
        await rm(profile, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
    }
    try {
        let port;
        for (let i = 0; i < 250 && !port && child.exitCode === null; i++) {
            const endpoint = await readFile(join(profile, 'DevToolsActivePort'), 'utf8').catch(
                () => '',
            );
            port = Number(endpoint.split('\n')[0]);
            if (!port) await delay(100);
        }
        if (!port)
            throw new Error('Chrome did not start local CDP; process exit=' + child.exitCode);
        browser = await chromium.connectOverCDP('http://127.0.0.1:' + port, { noDefaults: true });
        const [context] = browser.contexts();
        await context.addInitScript(observeRtc, REGION_SEAL_FRAME);
        await context.route(
            (url) => ['http:', 'https:'].includes(url.protocol) && url.hostname !== '127.0.0.1',
            (route) => route.abort('blockedbyclient'),
        );
        const page = context.pages()[0] ?? (await context.newPage());
        const signals = [];
        page.on('websocket', (ws) => {
            const watch =
                (kind) =>
                ({ payload }) => {
                    if (typeof payload !== 'string') return;
                    try {
                        const { type } = JSON.parse(payload);
                        if (typeof type === 'string' && type.startsWith('raid-star-')) {
                            signals.push({ type, kind, at: performance.now() });
                        }
                    } catch {
                        // Only preview signaling frames are relevant here.
                    }
                };
            ws.on('framesent', watch('send'));
            ws.on('framereceived', watch('receive'));
        });
        const peer = soulmoriPeer({
            page,
            label,
            origin,
            relay: RELAY,
            networkOnly: true,
            browserStarPreview: true,
        });
        await peer.open();
        const cover = await context.newPage();
        await cover.goto('data:text/html,<title>Visibility cover</title>');
        await page.bringToFront();
        return { page, cover, peer, signals, close, pid: child.pid };
    } catch (error) {
        await close();
        throw error;
    }
}

async function sample(p) {
    return p.page.evaluate(() => ({
        visibility: document.visibilityState,
        ready: Boolean(window.__soulmoriWorkerView?.ready ?? window.__soulmoriOnline?.ready),
        rtcCount: globalThis.__qaRtcSealTraffic.length,
        confirmedTick:
            (window.__soulmoriWorkerView ?? window.__soulmoriOnline)?.confirmedTick ?? null,
    }));
}

async function waitVisibility(participant, hidden) {
    const expected = hidden ? 'hidden' : 'visible';
    await (hidden ? participant.cover : participant.page).bringToFront();
    if ((await sample(participant)).visibility !== expected) {
        // Use a real native tab shortcut if CDP target activation did not
        // switch the selected tab. The DOM assertion is still mandatory.
        await participant.page.bringToFront();
        if (hidden) await exec('xdotool', ['key', 'ctrl+Tab']);
    }
    await participant.page.waitForFunction(
        (state) => document.visibilityState === state,
        expected,
        { polling: 100, timeout: 5000 },
    );
}

async function minimizeWindow(participant) {
    await waitVisibility(participant, false);
    const { stdout: windows } = await exec('xdotool', [
        'search',
        '--onlyvisible',
        '--pid',
        String(participant.pid),
    ]);
    const candidates = windows.trim().split(/\s+/).filter(Boolean);
    assert.ok(candidates.length > 0, 'No mapped host Chrome window owned by the test process');
    for (const windowId of candidates) {
        await exec('xdotool', ['windowminimize', '--sync', windowId], { timeout: 4000 });
    }
    await participant.page.waitForFunction(() => document.visibilityState === 'hidden', null, {
        polling: 100,
        timeout: 5000,
    });
}

async function stage(name, host, guest, hostHidden, guestHidden, minimizeHost = false) {
    if (minimizeHost) await minimizeWindow(host);
    else await waitVisibility(host, hostHidden);
    await waitVisibility(guest, guestHidden);
    const before = await Promise.all([host, guest].map(sample));
    assert.deepEqual(
        before.map((p) => p.visibility),
        [hostHidden ? 'hidden' : 'visible', guestHidden ? 'hidden' : 'visible'],
    );
    const boundary = performance.now();
    const first = before[1].confirmedTick;
    assert.ok(Number.isSafeInteger(first), 'Missing guest confirmed tick');
    const movement = (guestHidden ? host : guest).peer.move().catch(() => null);
    const changes = [];
    const visibilities = new Set();
    let prior = first;
    for (let i = 0; i < 60; i++) {
        await delay(150);
        const [hostView, guestView] = await Promise.all([sample(host), sample(guest)]);
        const tick = guestView.confirmedTick ?? prior;
        visibilities.add(hostView.visibility + '/' + guestView.visibility);
        if (tick > prior) changes.push(performance.now());
        prior = tick;
    }
    const end = await Promise.all([host, guest].map(sample));
    const trace = await Promise.all(
        [host, guest].map((p, i) =>
            p.page.evaluate(
                (start) => globalThis.__qaRtcSealTraffic.slice(start),
                before[i].rtcCount,
            ),
        ),
    );
    assert.deepEqual([...visibilities], [before.map((p) => p.visibility).join('/')]);
    const route = (p, type) =>
        p.signals.filter((row) => row.type === type && row.at >= boundary).map((row) => row.at);
    const sent = trace[0].filter((r) => r.kind === 'send');
    const received = trace[1].filter((r) => r.kind === 'receive');
    const result = {
        name,
        ready: end.map((p) => p.ready),
        visibility: [...visibilities],
        hostSealGaps: gaps(sent.map((r) => r.at)),
        guestReceiveGaps: gaps(received.map((r) => r.at)),
        guestProjectedPollGaps: gaps(changes),
        guestProjectedAdvanceTicks: prior - first,
        leaseRenewGaps: gaps(route(host, 'raid-star-renew')),
        leaseResponseGaps: gaps(route(host, 'raid-star-lease')),
        fences: route(guest, 'raid-star-frozen').length,
        lastGuestReceivedExclusiveTick: received.at(-1)?.to ?? null,
        foregroundMovement: await movement,
    };
    console.log(JSON.stringify(result));
    return result;
}

const site = await startLocalRelay({ port: 0 });
let host;
let guest;
try {
    host = await participant(site.url, 'visibility host');
    guest = await participant(site.url, 'visibility guest');
    assert.ok(host.signals.some(({ type }) => type === 'raid-star-start-granted'));
    assert.ok(guest.signals.some(({ type }) => type === 'raid-star-edge-open'));
    const baseline = await stage('foreground control', host, guest, false, false);
    const guestHidden = await stage('guest tab hidden', host, guest, false, true);
    // The worker's debug projection is read on requestAnimationFrame. A hidden
    // guest need not paint; make it visible and prove it reaches its received prefix.
    await waitVisibility(guest, false);
    const target = guestHidden.lastGuestReceivedExclusiveTick;
    const foregroundStarted = performance.now();
    let guestCaughtUp = false;
    if (Number.isSafeInteger(target)) {
        guestCaughtUp = await guest.page
            .waitForFunction(
                (tick) =>
                    (window.__soulmoriWorkerView ?? window.__soulmoriOnline)?.confirmedTick >=
                    tick - 1,
                target,
                { polling: 100, timeout: 5000 },
            )
            .then(
                () => true,
                () => false,
            );
    }
    const guestForegroundCatchupMs = guestCaughtUp
        ? Math.round(performance.now() - foregroundStarted)
        : null;
    const hostHidden = await stage('host tab hidden', host, guest, true, false);
    const hostMinimized = await stage('host OS window minimized', host, guest, true, false, true);
    assert.ok(baseline.hostSealGaps.count > 50 && baseline.guestReceiveGaps.count > 50);
    assert.ok(baseline.leaseRenewGaps.count > 1 && baseline.leaseResponseGaps.count > 1);
    const regression =
        !guestCaughtUp ||
        guestHidden.guestReceiveGaps.count < 100 ||
        [hostHidden, hostMinimized].some((result) => result.guestProjectedAdvanceTicks < 100) ||
        [guestHidden, hostHidden, hostMinimized].some(
            (result) => result.fences > 0 || !result.ready.every(Boolean),
        );
    console.log(
        JSON.stringify({
            hiddenTabContinuityRegression: regression,
            minimized: 'native X11 window mapped, then minimized; DOM hidden asserted',
            throttling: 'ordinary Chrome flags; 9s short exposure only',
            projectionSamplingMs: 150,
            guestForegroundCatchupMs,
        }),
    );
    assert.equal(
        regression,
        false,
        'Hidden tab stalled or fenced the raid; inspect separate host/guest telemetry above',
    );
} finally {
    await Promise.all([host?.close(), guest?.close()]);
    await site.close();
}

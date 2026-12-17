// Exact built Soulmori artifact + isolated Preview only (or explicit loopback workerd).
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs, promisify } from 'node:util';
import { chromium } from 'playwright';

const { values } = parseArgs({
    options: {
        commit: { type: 'string' },
        site: { type: 'string', default: '_site' },
        players: { type: 'string', default: '30' },
        'window-ms': { type: 'string', default: '5000' },
        'browser-executable': { type: 'string' },
        'local-health': { type: 'string' },
        'qa-gamekit-manifest': { type: 'string' },
        'health-via-curl': { type: 'boolean' },
        'transport-only': { type: 'boolean' },
    },
});
assert.match(values.commit ?? '', /^[\da-f]{40}$/u);
const count = Number(values.players);
const duration = Number(values['window-ms']);
assert([5, 30].includes(count));
assert(Number.isSafeInteger(duration) && duration >= 4000 && duration <= 30000);
const site = resolve(values.site);
const build = JSON.parse(await readFile(resolve(site, 'build.json'), 'utf8'));
assert.equal(build.commit, values.commit);
assert(
    !build.localFixture || values['local-health'],
    'A local fixture artifact cannot be used for Preview evidence',
);
if (values['qa-gamekit-manifest']) {
    const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
    assert.match(values['qa-gamekit-manifest'], /^[\da-f]{64}$/u);
    assert.equal(build.qaGameKitManifest, values['qa-gamekit-manifest']);
    assert.equal(build.gamekitDist, null, 'Do not label a QA candidate as an official dist');
    const manifestBytes = await readFile(resolve(site, 'qa-gamekit-manifest.json'));
    assert.equal(hash(manifestBytes), values['qa-gamekit-manifest']);
    const manifest = JSON.parse(manifestBytes);
    assert(Array.isArray(build.qaGameKitModules) && build.qaGameKitModules.length > 0);
    for (const module of build.qaGameKitModules) {
        assert.match(module, /^[a-z\d-]+\.js$/u);
        const expected = manifest.modules.find(({ file }) => file === module)?.sha256;
        assert.match(expected ?? '', /^[\da-f]{64}$/u);
        assert.equal(hash(await readFile(resolve(site, 'src/vendor/gamekit/' + module))), expected);
    }
} else {
    assert(
        typeof build.gamekitDist === 'string' && build.gamekitDist.length === 40,
        'A built official GameKit dist or separately validated QA candidate is required',
    );
}
const health = values['local-health']
    ? new URL(values['local-health'])
    : new URL(
          `https://gamekit-failover-${values.commit.slice(0, 8)}-bloom-soulmori-gamekit.byh-playground.workers.dev/health`,
      );
if (values['local-health']) {
    assert.equal(health.protocol, 'http:');
    assert.equal(health.hostname, '127.0.0.1');
    assert.equal(health.pathname, '/health');
    assert(!health.username && !health.password && !health.search && !health.hash);
}
async function readRelayHealth() {
    if (values['health-via-curl']) {
        const { stdout } = await promisify(execFile)('curl', [
            '--fail',
            '--silent',
            '--show-error',
            '--max-time',
            '15',
            health.href,
        ]);
        return JSON.parse(stdout);
    }
    const response = await fetch(health, { redirect: 'error', signal: AbortSignal.timeout(15000) });
    assert(response.ok);
    return response.json();
}
const relay = await readRelayHealth();
assert.equal(relay.available, true);
assert.equal(relay.commit, values.commit);
assert.equal(relay.version, build.version);
assert.match(relay.protocol, /^soulmori-raid-\d+$/u);
if (build.qaProtocol) assert.equal(relay.protocol, build.qaProtocol);
const healthSocket = new URL(health);
healthSocket.protocol = health.protocol === 'https:' ? 'wss:' : 'ws:';
healthSocket.pathname = '/multiplayer';
const mime = {
    '.html': 'text/html',
    '.js': 'text/javascript',
    '.mjs': 'text/javascript',
    '.css': 'text/css',
    '.json': 'application/json',
    '.webmanifest': 'application/manifest+json',
    '.glsl': 'text/plain',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.webp': 'image/webp',
    '.svg': 'image/svg+xml',
    '.ogg': 'audio/ogg',
    '.woff2': 'font/woff2',
};
const assets = createServer(async (req, res) => {
    try {
        const path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
        const file = resolve(site, '.' + (path === '/' ? '/index.html' : path));
        if (!file.startsWith(site + sep)) return res.writeHead(404).end();
        const bytes = await readFile(file);
        res.writeHead(200, {
            'content-type': mime[extname(file)] ?? 'application/octet-stream',
            'cross-origin-opener-policy': 'same-origin',
            'cross-origin-embedder-policy': 'require-corp',
        }).end(bytes);
    } catch {
        res.writeHead(404).end();
    }
});
await new Promise((done) => assets.listen(0, '127.0.0.1', done));
const origin = `http://127.0.0.1:${assets.address().port}`;

function percentile(values, p) {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.max(0, Math.ceil(sorted.length * p) - 1)] ?? null;
}

function observeWss(page) {
    const counter = { bytesSent: 0, framesSent: 0, sockets: 0, commits: [] };
    page.on('websocket', (socket) => {
        const url = new URL(socket.url());
        if (url.origin !== healthSocket.origin || url.pathname !== healthSocket.pathname) return;
        counter.sockets++;
        socket.on('framesent', ({ payload }) => {
            counter.bytesSent +=
                typeof payload === 'string' ? Buffer.byteLength(payload) : payload.byteLength;
            counter.framesSent++;
        });
        socket.on('framereceived', ({ payload }) => {
            if (typeof payload !== 'string' || !payload.startsWith('{"type":"raid-host-committed"'))
                return;
            const { packet } = JSON.parse(payload).record ?? {};
            if (!Number.isSafeInteger(packet?.toTick)) return;
            counter.commits.push({
                receivedAtMs: Date.now(),
                tick: packet.toTick,
                epoch: packet.epoch,
            });
            if (counter.commits.length > 1024) counter.commits.shift();
        });
    });
    return counter;
}

async function openPlayer(browser, index) {
    const context = await browser.newContext({
        viewport: { width: 390, height: 740 },
        reducedMotion: 'reduce',
        serviceWorkers: 'block',
    });
    await context.route(
        (url) =>
            ['http:', 'https:'].includes(url.protocol) &&
            ![origin, health.origin].includes(url.origin),
        (route) => route.abort('blockedbyclient'),
    );
    // Keep the build's verified live health result fixed during this WSS-only test.
    await context.route(health.href, (route) =>
        route.fulfill({
            json: relay,
            headers: {
                'access-control-allow-origin': '*',
                'cross-origin-resource-policy': 'cross-origin',
            },
        }),
    );
    await context.routeWebSocket(
        (url) => url.origin !== healthSocket.origin || url.pathname !== healthSocket.pathname,
        (socket) => socket.close({ code: 1008, reason: 'Isolated QA endpoint only' }),
    );
    await context.addInitScript((suppressDraw) => {
        window.__qaSuppressWebGlDraw = suppressDraw;
        const Native = globalThis.RTCPeerConnection;
        const connections = [];
        if (Native)
            globalThis.RTCPeerConnection = class ObserveRtc extends Native {
                constructor(...args) {
                    super(...args);
                    connections.push(this);
                }
            };
        window.__qaRtcApplicationBytes = async () => {
            let bytes = 0;
            let channels = 0;
            for (const pc of connections) {
                if (pc.connectionState === 'closed') continue;
                for (const stat of (await pc.getStats()).values()) {
                    if (stat.type === 'data-channel' && Number.isFinite(stat.bytesSent)) {
                        bytes += stat.bytesSent;
                        channels++;
                    }
                }
            }
            return { bytes, channels };
        };
        for (const Ctor of [globalThis.WebGLRenderingContext, globalThis.WebGL2RenderingContext]) {
            for (const key of [
                'drawArrays',
                'drawElements',
                'drawArraysInstanced',
                'drawElementsInstanced',
                'drawRangeElements',
            ]) {
                const draw = Ctor?.prototype[key];
                if (typeof draw !== 'function') continue;
                Ctor.prototype[key] = function observedDraw(...args) {
                    if (!window.__qaSuppressWebGlDraw) return draw.apply(this, args);
                };
            }
        }
    }, index !== renderedClientIndex);
    const page = await context.newPage();
    const errors = [];
    const wss = observeWss(page);
    page.on('pageerror', (error) => errors.push(error.message));
    const url = new URL(origin);
    for (const [key, value] of Object.entries({
        debug: '1',
        preview: '0',
        qaGraphics: '1',
        relay: health.href,
    })) {
        url.searchParams.set(key, value);
    }
    try {
        await page.goto(url.href, { waitUntil: 'domcontentloaded' });
        await page.bringToFront();
        await page.locator('.main-play').click({ timeout: 45000 });
        await page.waitForFunction(
            () => window.__soulmoriWorkerView?.ready && window.__soulmoriWorkerView?.authority,
            null,
            { timeout: 45000, polling: 100 },
        );
        const stats = await page.evaluate((suppressDraw) => {
            window.__qaSuppressWebGlDraw = suppressDraw;
            const view = window.__soulmoriWorkerView;
            return {
                id: view.playerId,
                mode: view.mode,
                isolated: crossOriginIsolated,
                authority: view.authority,
                peers: view.rtcPeers,
            };
        }, index !== renderedClientIndex);
        assert.equal(
            stats.mode,
            'shared',
            'The case requires the packaged SAB worker, not transfer or inline fallback',
        );
        assert.equal(stats.isolated, true);
        assert(
            page.workers().some((worker) => /\/pwa\/raid-worker\//u.test(worker.url())),
            'Missing immutable worker URL',
        );
        console.log('admitted packaged shared worker', index + 1, 'of', count);
        return { page, context, id: stats.id, admitted: stats.authority, errors, wss };
    } catch (error) {
        console.error(
            'admission diagnostics',
            index + 1,
            errors,
            await page
                .evaluate(() => ({
                    loading: document.querySelector('#loading')?.textContent,
                    status: window.__soulmoriWorkerView?.status,
                    authority: window.__soulmoriWorkerView?.authority,
                }))
                .catch(() => null),
        );
        await context.close();
        throw error;
    }
}

function snapshot(page, settings) {
    return page.evaluate(async ({ windowMs, startAt }) => {
        const values = [];
        const view = window.__soulmoriWorkerView;
        const sleep = (ms) => new Promise((done) => setTimeout(done, Math.max(0, ms)));
        await sleep(startAt - Date.now());
        const start = performance.now();
        for (let i = 0; ; i++) {
            const a = view.authority;
            values.push({
                elapsedMs: performance.now() - start,
                confirmedTick: view.confirmedTick,
                sampledAtMs: Date.now(),
                room: a?.roomId,
                host: a?.hostId,
                epoch: a?.epoch,
                kind: a?.hostKind,
                peers: view.rtcPeers.length,
                ready: view.ready,
            });
            if (performance.now() - start >= windowMs) break;
            await sleep(start + Math.min((i + 1) * 100, windowMs) - performance.now());
        }
        const backlog = (window.__qaBacklog ?? []).filter(
            ({ at }) => at >= startAt && at <= startAt + windowMs,
        );
        return { points: values, backlog };
    }, settings);
}

async function authorityWorkerProfiler(cdp) {
    let target;
    let serial = 0;
    const pending = new Map();
    cdp.on('Target.attachedToTarget', ({ sessionId, targetInfo }) => {
        if (targetInfo.type === 'worker' && /\/pwa\/raid-worker\//u.test(targetInfo.url))
            target = sessionId;
    });
    cdp.on('Target.receivedMessageFromTarget', ({ message, sessionId }) => {
        if (sessionId !== target) return;
        const record = JSON.parse(message);
        const request = pending.get(record.id);
        if (!request) return;
        pending.delete(record.id);
        clearTimeout(request.timer);
        if (record.error) request.reject(new Error(record.error.message));
        else request.resolve(record.result);
    });
    await cdp.send('Target.setAutoAttach', {
        autoAttach: true,
        waitForDebuggerOnStart: false,
        flatten: false,
    });
    for (let i = 0; !target && i < 20; i++) await delay(50);
    if (!target) throw Error('Actual packaged worker DevTools target unavailable');
    function send(method, params) {
        const id = ++serial;
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                pending.delete(id);
                reject(Error('Worker DevTools command timeout: ' + method));
            }, 3000);
            pending.set(id, { resolve, reject, timer });
            cdp.send('Target.sendMessageToTarget', {
                sessionId: target,
                message: JSON.stringify({ id, method, params }),
            }).catch((error) => {
                clearTimeout(timer);
                pending.delete(id);
                reject(error);
            });
        });
    }
    await send('Profiler.enable');
    await send('Profiler.setSamplingInterval', { interval: 1000 });
    return {
        start: () => send('Profiler.start'),
        async stop() {
            const { profile } = await send('Profiler.stop');
            const idle = new Set(
                profile.nodes
                    .filter(({ callFrame }) => callFrame.functionName === '(idle)')
                    .map(({ id }) => id),
            );
            const idleUs = profile.samples.reduce(
                (us, sample, i) => us + (idle.has(sample) ? profile.timeDeltas[i] : 0),
                0,
            );
            const sampleUs = profile.timeDeltas.reduce((a, b) => a + b, 0);
            // Profiler sampled script-thread non-idle estimate, not OS CPU utilization.
            return {
                sampleCount: profile.samples.length,
                sampleMs: sampleUs / 1000,
                nonIdleEstimatedMs: idle.size ? (sampleUs - idleUs) / 1000 : null,
                idleMarkerObserved: idle.size > 0,
            };
        },
    };
}

async function readDigests(page, from) {
    return page.evaluate(async (tick) => {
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
        const bytes = new TextEncoder();
        const states = await window.__soulmoriWorkerView.captureWindow(tick, 80);
        return Promise.all(
            states.map(async (state) => ({
                tick: state.simTick,
                ids: state.players.map(({ id }) => id),
                digest: Array.from(
                    new Uint8Array(
                        await crypto.subtle.digest('SHA-256', bytes.encode(canonical(state))),
                    ),
                    (byte) => byte.toString(16).padStart(2, '0'),
                ).join(''),
            })),
        );
    }, from);
}

const renderedClientIndex = 0;
const roster = [];
let browser;
try {
    browser = await chromium.launch({
        executablePath: values['browser-executable'] ?? process.env.CHROMIUM_EXECUTABLE_PATH,
        args: [
            '--disable-renderer-backgrounding',
            '--disable-background-timer-throttling',
            '--disable-backgrounding-occluded-windows',
            '--enable-unsafe-swiftshader',
        ],
    });
    for (let i = 0; i < count; i++) {
        const player = await openPlayer(browser, i);
        roster.push(player);
        if (i === 0 && values['transport-only']) {
            assert(
                values['qa-gamekit-manifest'],
                'Render isolation requires the QA presentation build',
            );
            await player.page.evaluate(() => {
                window.__qaSuppressWebGlDraw = true;
            });
        }
        const { roomId, epoch, hostId, hostKind, nextTick } = player.admitted;
        const baseline = roster[0].admitted;
        console.log('admission identity', {
            client: i + 1,
            roomId,
            epoch,
            hostId,
            hostKind,
            nextTick,
        });
        if (roomId !== baseline.roomId || epoch !== baseline.epoch || hostId !== baseline.hostId) {
            throw Error(
                'Admission changed room or authority before full roster: ' +
                    JSON.stringify({ anchor: baseline, newClient: player.admitted }),
            );
        }
    }
    assert.equal(new Set(roster.map(({ id }) => id)).size, count);
    const readAuthority = (page) => page.evaluate(() => window.__soulmoriWorkerView.authority);
    const current = await readAuthority(roster[0].page);
    const host = roster.find(({ id }) => id === current.hostId);
    console.log(
        'admitted roster authority',
        current,
        'expected original room player',
        roster[0].id,
    );
    assert(
        host && current.hostKind === 'player',
        'The chamber fell back before the steady P2P test',
    );
    const expectedRemotes = roster.filter((entry) => entry !== host).map(({ id }) => id);
    try {
        await host.page.waitForFunction(
            (expected) => expected.every((id) => window.__soulmoriWorkerView.rtcPeers.includes(id)),
            expectedRemotes,
            { timeout: 25000, polling: 100 },
        );
    } catch (error) {
        console.error(
            'RTC membership at timeout',
            JSON.stringify(
                await Promise.all(
                    roster.map(async ({ id, page }) => ({
                        id,
                        state: await page
                            .evaluate(() => {
                                const view = window.__soulmoriWorkerView;
                                return {
                                    authority: view?.authority,
                                    ready: view?.ready,
                                    peers: view?.rtcPeers,
                                    status: view?.status,
                                };
                            })
                            .catch(() => null),
                    })),
                ),
            ),
        );
        throw error;
    }
    const cdp = await host.context.newCDPSession(host.page);
    await cdp.send('Performance.enable');
    const taskMs = async () => {
        const { metrics } = await cdp.send('Performance.getMetrics');
        const seconds = metrics.find(({ name }) => name === 'TaskDuration')?.value;
        assert(Number.isFinite(seconds));
        return seconds * 1000;
    };
    let workerIssue;
    const profiler = await authorityWorkerProfiler(cdp).catch((error) => {
        workerIssue = error.message;
        return null;
    });
    let profilerStarted = false;
    try {
        await profiler?.start();
        profilerStarted = Boolean(profiler);
    } catch (error) {
        workerIssue = error.message;
    }
    const rtcBefore = await host.page.evaluate(() => window.__qaRtcApplicationBytes());
    const wssBefore = { ...host.wss };
    const mainBefore = await taskMs();
    const wallStart = performance.now();
    const startAt = Date.now() + 500;
    const input = Promise.all(
        roster.map(async ({ page }, index) => {
            const first = ['w', 'a', 's', 'd'][index % 4];
            const second = ['d', 'w', 'a', 's'][index % 4];
            await delay(Math.max(0, startAt - Date.now()) + 200);
            await page.keyboard.down(first);
            await delay(950);
            await page.keyboard.up(first);
            await page.keyboard.down(second);
            await delay(950);
            await page.keyboard.up(second);
        }),
    );
    const measurements = await Promise.all(
        roster.map(({ page }) => snapshot(page, { windowMs: duration, startAt })),
    );
    await input;
    const wallMs = performance.now() - wallStart;
    const mainActiveMs = (await taskMs()) - mainBefore;
    const rtcAfter = await host.page.evaluate(() => window.__qaRtcApplicationBytes());
    const wssAfter = { ...host.wss };
    const worker = profilerStarted
        ? await profiler.stop().catch((error) => {
              workerIssue = error.message;
              return null;
          })
        : null;
    await cdp.detach();

    const expectedAuthority = [current.roomId, current.epoch, current.hostId, 'player'];
    const rows = measurements.map(({ points, backlog }, index) => {
        for (const point of points) {
            assert.deepEqual(
                [point.room, point.epoch, point.host, point.kind],
                expectedAuthority,
                'Room or authority moved during steady state',
            );
            assert(point.ready, 'Client lost ready state');
        }
        const first = points[0];
        const last = points.at(-1);
        assert(last.confirmedTick > first.confirmedTick, 'Client confirmed ticks did not advance');
        const gaps = backlog.map(({ ticks }) => ticks);
        if (values['qa-gamekit-manifest'])
            assert(
                gaps.length >= Math.floor(duration / 500),
                'Missing live worker backlog samples',
            );
        return {
            client: index + 1,
            confirmedTps:
                ((last.confirmedTick - first.confirmedTick) * 1000) /
                (last.elapsedMs - first.elapsedMs),
            from: first.confirmedTick,
            through: last.confirmedTick,
            lagP95Ticks: percentile(gaps, 0.95),
            lagMaxTicks: gaps.length ? Math.max(...gaps) : null,
            lagObservableSamples: gaps.length,
            sealDrain: backlog
                .map(({ sealDrain }) => sealDrain)
                .filter(Boolean)
                .reduce(
                    (summary, drain) => ({
                        maxBurst: Math.max(summary.maxBurst, drain.queued),
                        maxRemaining: Math.max(summary.maxRemaining, drain.remaining),
                        maxObservedMs: Math.max(summary.maxObservedMs, drain.elapsedMs),
                    }),
                    { maxBurst: 0, maxRemaining: 0, maxObservedMs: 0 },
                ),
            // Compare outstanding work across replicas at the same confirmed boundary.
            // These are wall-clock receipt stamps, not precision worker CPU timings.
            backlogEvents: backlog
                .filter(({ ticks }) => ticks > 0)
                .map(({ at, ...event }) => ({ offsetMs: at - startAt, ...event })),
            observedMs: last.elapsedMs - first.elapsedMs,
        };
    });
    // Capture exact checkpoint digests after the timed window to keep serialization off the measured path.
    const compareFrom = Math.max(...rows.map(({ through }) => through)) + 12;
    const digests = await Promise.all(roster.map(({ page }) => readDigests(page, compareFrom)));
    const indexed = digests.map((points) => new Map(points.map((point) => [point.tick, point])));
    const common = [...indexed[0].keys()].filter((tick) =>
        indexed.every((index) => index.has(tick)),
    );
    assert(common.length >= 2, 'Fewer than two actual common confirmed checkpoints');
    for (const tick of common) {
        const matches = indexed.map((index) => index.get(tick));
        assert(
            matches.every(
                ({ ids }) => ids.length === count && roster.every(({ id }) => ids.includes(id)),
            ),
        );
        assert.equal(
            new Set(matches.map(({ digest }) => digest)).size,
            1,
            'Divergent confirmed checkpoint: ' + tick,
        );
    }
    for (const entry of roster) assert.deepEqual(entry.errors, []);
    assert(rtcBefore.channels > 0 && rtcAfter.channels === rtcBefore.channels);
    const rtcBytes = rtcAfter.bytes - rtcBefore.bytes;
    assert(rtcBytes > 0, 'No bytes attributed to actual RTC data channels');
    console.log(
        JSON.stringify({
            players: count,
            workerMode: 'shared',
            sampleMs: duration,
            preview: !values['local-health'],
            protocol: relay.protocol,
            qaGameKitManifest: build.qaGameKitManifest ?? null,
            commit: relay.commit,
            oneStablePlayerAuthority: true,
            hostAllowedToDraw: !values['transport-only'] && host === roster[renderedClientIndex],
            sameConfirmedStateTicks: common,
            mainThread: {
                metric: 'CDP TaskDuration delta/wall, includes monitoring margins',
                activeMs: mainActiveMs,
                wallMs,
                activeFraction: mainActiveMs / wallMs,
            },
            simulationWorker: worker ?? {
                unavailable: workerIssue ?? 'Could not collect profiler sample',
            },
            rtcApplicationOutbound: { bytes: rtcBytes, channels: rtcAfter.channels },
            websocketApplicationOutbound: {
                bytes: wssAfter.bytesSent - wssBefore.bytesSent,
                frames: wssAfter.framesSent - wssBefore.framesSent,
                socketsSeen: wssAfter.sockets,
            },
            backlogDefinition:
                'The application worker reports sealedThrough minus appliedTick via its existing diagnostic path (~250ms samples); sub-sample spikes are not covered.',
            rendering: values['transport-only']
                ? 'Anchor rendered first admission; all draws suppressed during the full roster window; packed simulation and real transports retained'
                : 'Anchor renders; other tabs suppress presentation to retain real UI controls, packaged workers, simulation, and WSS/RTC without shader warmup',
            clientConfirmedTps: {
                min: Math.min(...rows.map(({ confirmedTps }) => confirmedTps)),
                p50: percentile(
                    rows.map(({ confirmedTps }) => confirmedTps),
                    0.5,
                ),
            },
            rows,
        }),
    );
    if (values['transport-only']) {
        const offenders = rows.filter(({ lagP95Ticks }) => lagP95Ticks !== 0);
        assert.deepEqual(
            offenders,
            [],
            'At least one client missed the zero-tick p95 backlog target',
        );
    }
} finally {
    await browser?.close();
    await new Promise((done) => assets.close(done));
}

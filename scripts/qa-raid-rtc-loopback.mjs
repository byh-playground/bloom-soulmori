// QA-only loopback Worker and Chromium. No production network targets.
import assert from 'node:assert/strict';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';
import { startLocalRelay } from '../server/local.js';
import { RAID_COMPATIBILITY } from '../src/raid/network-settings.js';
import { isolateMixedRendering } from './qa-multiplayer-paint.mjs';
import { bundleAuthority } from './build-raid-worker.mjs';
import { startPreviewLatency } from './qa-preview-latency.mjs';

const { values: args } = parseArgs({
    options: {
        commit: { type: 'string' },
        scenario: { type: 'string', default: 'baseline' },
        'browser-executable': { type: 'string' },
        samples: { type: 'string', default: '1' },
        'jitter-ms': { type: 'string', default: '0' },
        'one-way-ms': { type: 'string', default: '0' },
        players: { type: 'string', default: '5' },
        compare: { type: 'string', default: 'candidate' },
        'preview-health-url': { type: 'string' },
        'slow-witness-ms': { type: 'string', default: '0' },
    },
});
assert.match(args.commit ?? '', /^[\da-f]{40}$/);
const PREVIEW = args['preview-health-url']
    ? verifiedPreviewOrigin(args['preview-health-url'], args.commit)
    : 'http://127.0.0.1:18801';
function verifiedPreviewOrigin(raw, commit) {
    const url = new URL(raw);
    assert.equal(url.protocol, 'https:');
    assert.equal(
        url.hostname,
        'gamekit-failover-' +
            commit.slice(0, 8) +
            '-bloom-soulmori-gamekit.byh-playground.workers.dev',
    );
    assert.equal(url.pathname, '/health');
    assert(!(url.username || url.password || url.port || url.search || url.hash));
    return url.origin;
}
assert(['baseline', 'standby', 'server', 'dual-rtc', 'steady'].includes(args.scenario));
const dualRtc = args.scenario === 'dual-rtc';
const workerRecovery = dualRtc || args.scenario === 'server';
const mirrorCut = { active: false, dropped: 0 };
const oneWayMs = Number(args['one-way-ms']);
const clients = Number(args.players);
const slowWitnessMs = Number(args['slow-witness-ms']);
assert(Number.isInteger(slowWitnessMs) && slowWitnessMs >= 0 && slowWitnessMs <= 650);
assert(Number.isInteger(oneWayMs) && oneWayMs >= 0 && oneWayMs <= 150);
assert(Number.isInteger(clients) && clients >= 2 && clients <= 30);
assert(['candidate', 'direct-control'].includes(args.compare));
const samples = Number(args.samples);
const jitterMs = Number(args['jitter-ms']);
assert(Number.isInteger(samples) && samples >= 1 && samples <= 50);
assert(Number.isInteger(jitterMs) && jitterMs >= 0 && jitterMs <= 40);
assert(args.scenario !== 'baseline' || (samples === 1 && jitterMs === 0));
const health = await fetch(PREVIEW + '/health', {
    redirect: 'error',
    signal: AbortSignal.timeout(12000),
});
assert(health.ok, 'Preview health request failed');
const receivedHealth = await health.json();
assert.equal(receivedHealth.available, true);
assert.equal(receivedHealth.commit, args.commit);
assert.equal(receivedHealth.protocol, RAID_COMPATIBILITY.protocol);
assert.equal(receivedHealth.version, RAID_COMPATIBILITY.version);
console.log('isolated Preview build verified', receivedHealth);

// Send the same self-contained runtime from the actual HTTP server. A route
// interception at the page level cannot reliably supply worker module imports.
const assets = await startLocalRelay({ port: 0, packagedRuntime: await bundleAuthority() });
assets.setAvailable(false);
const entries = [];
let browser;
let latency;
let relayOrigin = PREVIEW;
const commitReplies = { retry: 0, invalid: 0 };

function observeAuthorityFrames(socket, trace) {
    const pending = new Map();
    const read = (payload) => {
        if (
            typeof payload !== 'string' ||
            !/^\{"type":"raid-host-(?:commit|reply|authority|rtc-mirror|rtc-window|rtc-freeze|rtc-report)"/u.test(
                payload,
            )
        )
            return null;
        try {
            return JSON.parse(payload);
        } catch {
            return null;
        }
    };
    const note = (event) => {
        trace.push({ at: Date.now(), ...event });
        if (trace.length > 32) trace.shift();
    };
    socket.on('framesent', ({ payload }) => {
        const message = read(payload);
        if (
            !['raid-host-commit', 'raid-host-rtc-mirror', 'raid-host-rtc-window'].includes(
                message?.type,
            )
        )
            return;
        if (pending.size >= 40) pending.delete(pending.keys().next().value);
        pending.set(message.id, {
            at: Date.now(),
            from: message.packet?.fromTick,
            to: message.packet?.toTick,
            type: message.type,
        });
    });
    socket.on('framereceived', ({ payload }) => {
        const message = read(payload);
        if (message?.type === 'raid-host-authority') {
            const { group, standbyId, nextTick, leaseUntilMs } = message.state;
            note({
                kind: 'authority',
                epoch: group.epoch,
                host: group.hostId,
                standbyId,
                nextTick,
                leaseUntilMs,
                rtcVoters: message.state.rtcVoters,
                rtcGrantedThrough: message.state.rtcGrantedThrough,
            });
        } else if (message?.type === 'raid-host-reply' && pending.has(message.id)) {
            const request = pending.get(message.id);
            pending.delete(message.id);
            const status = message.result.status;
            if (Object.hasOwn(commitReplies, status)) commitReplies[status]++;
            note({
                kind: request.type.slice('raid-host-'.length) + '-ack',
                ms: Date.now() - request.at,
                status: message.result.status,
                from: request.from,
                to: request.to,
            });
        }
    });
    socket.on('close', () => note({ kind: 'closed', pending: [...pending.values()] }));
}

async function openClient(number) {
    const context = await browser.newContext({
        viewport: { width: 390, height: 750 },
        reducedMotion: 'reduce',
        serviceWorkers: 'block',
    });
    await context.route(
        (url) =>
            ['http:', 'https:'].includes(url.protocol) &&
            ![assets.url, relayOrigin].includes(url.origin),
        (route) => route.abort('blockedbyclient'),
    );
    // Pin each test tab to the exact online build whose real health was
    // verified above. A repeated browser health probe must not silently turn
    // this transport benchmark into single-player fallback (paint is isolated).
    await context.route(relayOrigin + '/health', (route) =>
        route.fulfill({
            status: 200,
            json: receivedHealth,
            headers: {
                'access-control-allow-origin': '*',
                'cross-origin-resource-policy': 'cross-origin',
            },
        }),
    );
    await context.routeWebSocket(
        (url) => {
            const upstream = new URL(relayOrigin);
            const protocol = upstream.protocol === 'https:' ? 'wss:' : 'ws:';
            return url.protocol !== protocol || url.host !== upstream.host;
        },
        (socket) => socket.close({ code: 1008, reason: 'Isolated Preview only' }),
    );
    if (args.scenario === 'server') {
        await context.addInitScript(() => {
            // Inject a complete direct-mesh outage without touching the control socket.
            // Merely closing two players lets another surviving candidate warm instead.
            globalThis.RTCPeerConnection = class UnavailableRtc {
                constructor() {
                    throw new Error('RTC unavailable in the server-recovery test');
                }
            };
        });
    }
    const page = await context.newPage();
    const errors = [];
    const previews = [];
    const network = [];
    const recordHttp = (value) => {
        network.push(value);
        if (network.length > 16) network.shift();
    };
    page.on('requestfailed', (request) => {
        const target = new URL(request.url());
        if (target.origin === relayOrigin || target.origin === assets.url) {
            recordHttp({ path: target.pathname, failed: request.failure()?.errorText });
        }
    });
    page.on('response', (response) => {
        const target = new URL(response.url());
        if (target.origin === relayOrigin && target.pathname === '/health') {
            recordHttp({ path: target.pathname, status: response.status() });
        }
    });
    page.on('pageerror', (error) => errors.push(error.message));
    const trace = [];
    page.on('websocket', (socket) => {
        previews.push(socket.url());
        observeAuthorityFrames(socket, trace);
    });
    const painted = await isolateMixedRendering(page, assets.url);
    const url = new URL('/', assets.url);
    const params = {
        debug: '1',
        preview: '0',
        qaGraphics: '1',
        relay: relayOrigin + '/health',
    };
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    await page.goto(url.href, { waitUntil: 'domcontentloaded' });
    await page.locator('.main-play').click({ timeout: 45000 });
    const ready = await waitReady(page).catch(async (error) => {
        const screen = await page.evaluate(() => ({
            loader: document.getElementById('loading')?.innerText?.slice(0, 240),
            raidGuide: document.getElementById('raid-guide')?.innerText?.slice(0, 240),
            workers: Boolean(window.__soulmoriWorkerView),
        }));
        console.error('admission timeout', number, {
            errors,
            trace,
            network,
            screen,
            state: await readState(page),
        });
        throw error;
    });
    const entry = Object.assign({ number, page, context, errors, previews, trace }, ready);
    painted();
    assert(
        ['shared', 'transfer'].includes(ready.mode),
        'Expected the production-format simulation worker, not inline',
    );
    entries.push(entry);
    console.log('joined page', number, 'authority', entry.mode, 'seat', entry.id);
    return entry;
}

async function waitReady(page) {
    await page.waitForFunction(
        () => {
            const worker = window.__soulmoriWorkerView;
            const online = window.__soulmoriOnline;
            return worker
                ? worker.ready && worker.player
                : online?.ready &&
                      online.checkpoint().players.some(({ id }) => id === online.playerId);
        },
        null,
        { timeout: 45000, polling: 100 },
    );
    return page.evaluate(() => {
        const view = window.__soulmoriWorkerView ?? window.__soulmoriOnline;
        return {
            id: view.playerId,
            mode: view.mode ?? 'legacy',
            confirmedTick: view.confirmedTick,
        };
    });
}

async function captureDigestWindow(page, from) {
    return page.evaluate(async (cursor) => {
        const canonical = (value) => {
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
        };
        const encoder = new TextEncoder();
        const states = await window.__soulmoriWorkerView.captureWindow(cursor, 96);
        return Promise.all(
            states.map(async (state) => ({
                tick: state.simTick,
                seats: state.players.map(({ id }) => id),
                sha: Array.from(
                    new Uint8Array(
                        await crypto.subtle.digest('SHA-256', encoder.encode(canonical(state))),
                    ),
                    (byte) => byte.toString(16).padStart(2, '0'),
                ).join(''),
            })),
        );
    }, from);
}

async function compareConfirmed(label, roster) {
    const seats = roster.map(({ id }) => id);
    assert.equal(new Set(seats).size, seats.length);
    const heads = await Promise.all(
        roster.map(({ page }) =>
            page.evaluate(() => {
                const view = window.__soulmoriWorkerView;
                return Math.max(view.tick, view.confirmedTick);
            }),
        ),
    );
    const from = Math.max(...heads) + 12;
    const match = await Promise.all(roster.map(({ page }) => captureDigestWindow(page, from)));
    const maps = match.map((records) => new Map(records.map((record) => [record.tick, record])));
    const common = [...maps[0].keys()].filter((tick) => maps.every((samples) => samples.has(tick)));
    assert(
        common.length >= 2,
        label +
            ': fewer than two retained common ticks, windows: ' +
            JSON.stringify(match.map((records) => records.map(({ tick }) => tick))),
    );
    for (const tick of common) {
        const states = maps.map((samples) => samples.get(tick));
        assert(states.every((state) => seats.every((id) => state.seats.includes(id))));
        assert.equal(
            new Set(states.map(({ sha }) => sha)).size,
            1,
            label + ': divergent confirmed world at ' + tick,
        );
    }
    console.log(JSON.stringify({ label, comparedConfirmedTicks: common, clients: roster.length }));
    return common.at(-1);
}

async function reconnect(entry) {
    await entry.page.reload({ waitUntil: 'domcontentloaded' });
    const restored = await waitReady(entry.page);
    assert.equal(restored.id, entry.id, 'Reload allocated a new seat');
    assert(restored.confirmedTick >= entry.confirmedTick, 'Reconnect reset the authority tick');
}

async function readState(page) {
    return page.evaluate(() => {
        const view = window.__soulmoriWorkerView ?? window.__soulmoriOnline;
        return {
            ready: view?.ready,
            tick: view?.tick,
            confirmedTick: view?.confirmedTick,
            authority: view?.authority ?? null,
            rtcPeers: view?.rtcPeers ?? [],
            status: view?.status,
        };
    });
}

async function getAuthority(page) {
    return (await readState(page)).authority;
}

async function waitStableStar(roster) {
    const start = Date.now();
    let stableSince = 0;
    let stableKey;
    let voterCount = 0;
    while (Date.now() - start < (roster.length > 5 ? 18000 : 7500)) {
        const states = await Promise.all(roster.map(({ page }) => readState(page)));
        const current = states[0].authority;
        for (const event of roster[0].trace) {
            voterCount = Math.max(voterCount, event.rtcVoters?.length ?? 0);
        }
        assert(
            states.every(({ authority }) => authority?.epoch === 0),
            'Healthy host changed before the forced exit: ' + JSON.stringify(states),
        );
        const mirrorReady =
            (!dualRtc || current?.standbyId) &&
            roster[0].trace.filter(
                ({ kind, status }) => kind === 'rtc-mirror-ack' && status === 'committed',
            ).length >= 2;
        if (
            args.scenario !== 'server' &&
            args.compare === 'candidate' &&
            (!mirrorReady || ((dualRtc || slowWitnessMs) && voterCount < 4))
        ) {
            await new Promise((resolve) => setTimeout(resolve, 125));
            continue;
        }
        const standby = roster.findIndex(({ id }) => id === current?.standbyId);
        const ready =
            standby >= 0 &&
            states.every(({ ready, authority, rtcPeers }, i) => {
                if (
                    !ready ||
                    authority?.standbyId !== current.standbyId ||
                    authority.hostId !== roster[0].id
                )
                    return false;
                if (args.scenario === 'server') return rtcPeers.length === 0;
                // Measure the whole roster even if an individual RTC route is degraded.
                // Link coverage is reported separately; a missing link is not hidden.
                if (args.scenario === 'steady') return true;
                return (
                    i === standby ||
                    i === 0 ||
                    (rtcPeers.includes(roster[standby].id) &&
                        states[standby].rtcPeers.includes(roster[i].id))
                );
            });
        if (!ready) {
            stableSince = 0;
        } else if (stableKey !== current.standbyId || !stableSince) {
            stableKey = current.standbyId;
            stableSince = Date.now();
        } else if (Date.now() - stableSince >= 1300) {
            return current;
        }
        await new Promise((resolve) => setTimeout(resolve, 125));
    }
    const states = await Promise.all(roster.map(({ page }) => readState(page)));
    throw Error(
        'Did not establish the requested RTC conditions before forced outage: ' +
            JSON.stringify(states),
    );
}

async function proveSlowWitness(primary, standby, roster, authority) {
    if (!slowWitnessMs) return;
    const trace = primary.trace.findLast(({ rtcVoters }) => rtcVoters?.length >= 4);
    const target = roster.find(
        ({ id }) => id !== primary.id && id !== standby.id && trace?.rtcVoters?.includes(id),
    );
    assert(target, 'No eligible slow-witness seat');
    await target.page.evaluate(async (delay) => {
        const { RegionRtcWitnessWire } = await import('/src/vendor/gamekit/multiplayer.js');
        const wire = new RegionRtcWitnessWire();
        const base = RTCDataChannel.prototype.send;
        window.__qaDelayedWitnessAcks = 0;
        RTCDataChannel.prototype.send = function (payload) {
            const bytes =
                payload instanceof Uint8Array
                    ? payload
                    : payload instanceof ArrayBuffer
                      ? new Uint8Array(payload)
                      : null;
            if (bytes && wire.decode(bytes)?.kind === 'held') {
                window.__qaDelayedWitnessAcks++;
                setTimeout(() => {
                    if (this.readyState === 'open') base.call(this, bytes);
                }, delay);
                return;
            }
            base.call(this, payload);
        };
    }, slowWitnessMs);
    const before = await readState(primary.page);
    await target.page.waitForFunction(() => window.__qaDelayedWitnessAcks >= 3, null, {
        timeout: 3500,
    });
    const latest = await readState(primary.page);
    assert.equal(latest.authority.epoch, authority.epoch);
    assert(latest.confirmedTick >= before.confirmedTick + 2);
    console.log('slow direct witness did not block peers', {
        delayMs: slowWitnessMs,
        before: before.confirmedTick,
        after: latest.confirmedTick,
    });
}

async function proveFailover(roster, beforeTick) {
    // Implemented by the new runtime's QA checkpoint projection; never infer authority from join order.
    // Expected shape: { roomId, epoch, hostId, standbyId, hostKind }.
    const current = await waitStableStar(roster);
    assert(
        current?.roomId && current.hostKind === 'player' && current.hostId && current.standbyId,
        'No authenticated player-host/standby test evidence on this build',
    );
    const primary = roster.find(({ id }) => id === current.hostId);
    const standby = roster.find(({ id }) => id === current.standbyId);
    assert(primary && standby && primary !== standby);
    await proveSlowWitness(primary, standby, roster, current);
    const toClose = workerRecovery ? [primary, standby] : [primary];
    const survivors = roster.filter((entry) => !toClose.includes(entry));
    console.log(
        'pre-fault authority trace',
        JSON.stringify(toClose.map(({ trace }) => trace.slice(-10))),
    );
    console.log('forcing authority exit', args.scenario, current);
    await Promise.all(
        survivors.map(({ page }) =>
            page.evaluate((epoch) => {
                const view = window.__soulmoriWorkerView;
                const proof = { tick: view.confirmedTick, oldAt: null };
                window.__failoverProof = proof;
                proof.timer = setInterval(() => {
                    if (view.authority?.epoch !== epoch || view.confirmedTick <= proof.tick) return;
                    proof.tick = view.confirmedTick;
                    proof.oldAt = Date.now();
                }, 10);
            }, current.epoch),
        ),
    );
    await Promise.all(
        survivors.map(async ({ page }) => {
            try {
                await page.waitForFunction(() => window.__failoverProof.oldAt, null, {
                    timeout: 3000,
                });
            } catch (error) {
                const observed = await readState(page);
                if (observed.authority?.epoch !== current.epoch) {
                    throw Error(
                        'Healthy host changed before the forced exit: ' + JSON.stringify(observed),
                        {
                            cause: error,
                        },
                    );
                }
                throw error;
            }
        }),
    );
    let unmirroredBoundary;
    if (dualRtc) {
        const beforeCut = (await readState(primary.page)).confirmedTick;
        assert.equal(primary, roster[0]);
        mirrorCut.active = true;
        const start = Date.now();
        let latest = beforeCut;
        while (Date.now() - start < 300) {
            latest = (await readState(primary.page)).confirmedTick;
            if (mirrorCut.dropped >= 2 && latest >= beforeCut + 2) break;
            await new Promise((resolve) => setTimeout(resolve, 8));
        }
        assert(mirrorCut.dropped >= 2, 'QA did not cut two old host mirror writes');
        assert(latest >= beforeCut + 2, 'Old host did not advance with mirror writes withheld');
        unmirroredBoundary = latest;
        console.log('cut an actual RTC-confirmed prefix before Worker mirroring', {
            beforeCut,
            lastApplied: latest,
            droppedMirrors: mirrorCut.dropped,
        });
    }
    const killedAt = Date.now();
    await Promise.all(toClose.map(({ page }) => page.close({ runBeforeUnload: false })));
    const next = await Promise.all(
        survivors.map(async ({ page, id, trace }) => {
            const recoveredAt = await page
                .waitForFunction(
                    ({ epoch, roomId, expectedHost }) => {
                        const view = window.__soulmoriWorkerView ?? window.__soulmoriOnline;
                        const authority = view?.authority;
                        if (authority?.roomId !== roomId || authority.epoch <= epoch || !view.ready)
                            return false;
                        if (view.confirmedTick <= authority.nextTick) return false;
                        const hasExpectedHost = expectedHost
                            ? authority.hostKind === 'player' && authority.hostId === expectedHost
                            : authority.hostKind === 'server';
                        if (!hasExpectedHost) return false;
                        const proof = window.__failoverProof;
                        clearInterval(proof.timer);
                        return { resumedAt: Date.now(), oldAt: proof.oldAt };
                    },
                    {
                        epoch: current.epoch,
                        roomId: current.roomId,
                        expectedHost: workerRecovery ? null : standby.id,
                    },
                    { timeout: 15000, polling: 20 },
                )
                .catch(async (error) => {
                    console.error('survivor on timeout', id, await readState(page), trace);
                    throw error;
                });
            const state = await waitReady(page);
            assert.equal(state.id, id, 'Surviving client was reseated');
            const assignment = await getAuthority(page);
            const { resumedAt, oldAt } = await recoveredAt.jsonValue();
            assert(Number.isFinite(oldAt) && oldAt <= resumedAt);
            return { ...assignment, recoveryMs: resumedAt - killedAt, outageMs: resumedAt - oldAt };
        }),
    );
    console.log(
        'observed per-client recovery ms',
        next.map(({ recoveryMs }) => recoveryMs),
    );
    const worst = Math.max(...next.map(({ outageMs }) => outageMs));
    console.log(
        'observed per-client confirmed-stream gaps ms',
        next.map(({ outageMs }) => outageMs),
    );
    assert.equal(
        new Set(next.map(({ roomId, epoch, hostId }) => JSON.stringify([roomId, epoch, hostId])))
            .size,
        1,
    );
    if (dualRtc) {
        assert(
            next.every(({ nextTick }) => nextTick >= unmirroredBoundary),
            'New authority lost an applied RTC tick',
        );
    }
    if (workerRecovery) {
        const tps = await survivors[0].page.evaluate(async () => {
            const view = window.__soulmoriWorkerView;
            const start = view.confirmedTick;
            const time = performance.now();
            await new Promise((resolve) => setTimeout(resolve, 2500));
            return ((view.confirmedTick - start) * 1000) / (performance.now() - time);
        });
        console.log('steady Worker fallback confirmed TPS', tps.toFixed(2));
        assert(tps >= 17 && tps <= 23, 'Expected 20 TPS after Worker takeover, got ' + tps);
    }
    assert(
        (await compareConfirmed('same room after forced authority exit', survivors)) > beforeTick,
    );
    return { survivors, worst };
}

function assertClientIsolation() {
    for (const entry of entries) {
        assert.deepEqual(entry.errors, []);
        assert(entry.previews.every((url) => new URL(url).host === new URL(relayOrigin).host));
    }
}

function numbers(values) {
    if (!values.length) return null;
    const sorted = values.toSorted((a, b) => a - b);
    return {
        n: sorted.length,
        p50: sorted[Math.ceil(sorted.length * 0.5) - 1],
        p95: sorted[Math.ceil(sorted.length * 0.95) - 1],
        max: sorted.at(-1),
    };
}

async function sampleSteady(roster) {
    const page = roster[0].page;
    await page.bringToFront();
    await page.locator('#canvas-container canvas').focus();
    const linkState = await Promise.all(roster.map(({ page }) => readState(page)));
    const hostId = roster[0].id;
    const directSeats = linkState
        .slice(1)
        .filter(({ rtcPeers }) => rtcPeers.includes(hostId)).length;
    const before = latency && { ...latency.profile };
    const results = roster.map(({ page }) =>
        page.evaluate(async () => {
            const view = window.__soulmoriWorkerView;
            const start = performance.now();
            const firstTick = view.confirmedTick;
            let tick = firstTick;
            let last = start;
            const gaps = [];
            const backlog = [];
            const workerRtt = [];
            let invalid = false;
            const epoch = view.authority.epoch;
            const sample = setInterval(() => {
                if (view.authority.epoch !== epoch) invalid = true;
                const value = view.confirmedTick;
                if (value <= tick) return;
                const now = performance.now();
                gaps.push(now - last);
                tick = value;
                last = now;
            }, 8);
            try {
                for (let i = 0; i < 28; i++) {
                    const metrics = await view.networkSample();
                    if (Number.isFinite(metrics?.confirmedBacklog))
                        backlog.push(metrics.confirmedBacklog);
                    if (Number.isFinite(metrics?.rttMs)) workerRtt.push(metrics.rttMs);
                    await new Promise((resolve) => setTimeout(resolve, 225));
                }
            } finally {
                clearInterval(sample);
            }
            return {
                gaps,
                backlog,
                workerRtt,
                invalid,
                confirmedTps: ((tick - firstTick) * 1000) / (performance.now() - start),
            };
        }),
    );
    const inputs = (async () => {
        for (const key of ['d', 'w', 'a', 's', 'd', 'w', 'a', 's']) {
            await page.keyboard.down(key);
            try {
                await new Promise((resolve) => setTimeout(resolve, 480));
            } finally {
                await page.keyboard.up(key);
            }
            await new Promise((resolve) => setTimeout(resolve, 240));
        }
    })();
    const [all] = await Promise.all([Promise.all(results), inputs]);
    assert(
        all.every((entry) => !entry.invalid),
        'A steady run changed authority',
    );
    assert(
        all.every(({ backlog }) => backlog.length >= 20),
        'Insufficient backlog samples',
    );
    assert(
        all.every(({ gaps }) => gaps.length >= 15),
        'Insufficient applied confirmation samples',
    );
    const after = latency?.profile;
    console.log(
        'MATCHED_STEADY ' +
            JSON.stringify({
                arm: args.compare,
                clients: roster.length,
                oneWayMs,
                jitterMs,
                directSeats,
                appliedGapMs: numbers(all.flatMap(({ gaps }) => gaps)),
                worstSeatAppliedGapP95Ms: Math.max(...all.map(({ gaps }) => numbers(gaps).p95)),
                backlogTicks: numbers(all.flatMap(({ backlog }) => backlog)),
                observedWssRttMs: numbers(all.flatMap(({ workerRtt }) => workerRtt)),
                tpsByClient: all.map(({ confirmedTps }) => confirmedTps),
                relayPayloadBytes: before
                    ? {
                          fromAllClients: after.upstreamBytes - before.upstreamBytes,
                          toAllClients: after.downstreamBytes - before.downstreamBytes,
                      }
                    : null,
            }),
    );
}

async function verifyCapacityHash(roster) {
    // One sample per seat instead of 96 ticks per tab, which can delay the
    // co-located host process enough to trigger an artificial lease expiry.
    const heads = await Promise.all(roster.map(async ({ page }) => (await readState(page)).tick));
    const tick = Math.max(...heads) + 32;
    const points = await Promise.all(
        roster.map(({ page }) =>
            page.evaluate((at) => window.__soulmoriWorkerView.capture(at), tick),
        ),
    );
    assert(
        points.every(
            (point) => point?.tick === tick && point.state.players.length === roster.length,
        ),
    );
    const texts = points.map(({ state }) => JSON.stringify(state));
    assert.equal(new Set(texts).size, 1, 'Capacity state diverged on the same confirmed tick');
    console.log('Capacity common confirmed state', { tick, clients: points.length });
}

async function runScenario() {
    mirrorCut.active = false;
    mirrorCut.dropped = 0;
    const roster = [];
    const initialCount = args.scenario === 'baseline' ? 4 : clients;
    for (let i = 0; i < initialCount; i++) roster.push(await openClient(i + 1));
    const firstTick =
        args.scenario === 'steady'
            ? (await readState(roster[0].page)).confirmedTick
            : await compareConfirmed('starting roster confirmed', roster);
    const assignments = await Promise.all(roster.map(({ page }) => getAuthority(page)));
    assert(
        assignments.every(
            (state) =>
                state?.roomId === assignments[0]?.roomId &&
                state?.epoch === 0 &&
                state?.hostId === roster[0].id,
        ),
        'healthy admissions must not replace the starting host',
    );

    if (args.scenario === 'steady') {
        await waitStableStar(roster);
        await sampleSteady(roster);
        if (clients > 5) await verifyCapacityHash(roster);
        assertClientIsolation();
        return null;
    }
    const { survivors, worst } =
        args.scenario === 'baseline'
            ? { survivors: roster, worst: null }
            : await proveFailover(roster, firstTick);
    if (samples > 1) {
        assertClientIsolation();
        return worst;
    }
    survivors.push(await openClient(initialCount + 1));
    const joinedTick = await compareConfirmed('late join shares confirmed state', survivors);
    await reconnect(survivors.at(-1));
    assert(
        (await compareConfirmed(
            'reload keeps same seat and confirms newer common tick',
            survivors,
        )) > joinedTick,
    );
    assertClientIsolation();
    console.log(
        'Passed stated Preview scenario only; rendering isolated, no boss completion or reward persistence exercised.',
    );
    return worst;
}

try {
    if (jitterMs || dualRtc || oneWayMs) {
        latency = await startPreviewLatency(PREVIEW, receivedHealth, jitterMs, {
            baseMs: oneWayMs,
            dropUpstream: (data, binary) => {
                if (
                    !mirrorCut.active ||
                    binary ||
                    !data.toString().startsWith('{"type":"raid-host-rtc-mirror"')
                ) {
                    return false;
                }
                mirrorCut.dropped++;
                return true;
            },
        });
        relayOrigin = latency.url;
    }
    browser = await chromium.launch({
        executablePath: args['browser-executable'] ?? process.env.CHROMIUM_EXECUTABLE_PATH,
        args: [
            '--disable-background-timer-throttling',
            '--disable-renderer-backgrounding',
            '--disable-backgrounding-occluded-windows',
            '--enable-unsafe-swiftshader',
            '--allow-loopback-in-peer-connection',
            '--disable-features=WebRtcHideLocalIpsWithMdns',
        ],
    });
    const gaps = [];
    for (let sample = 1; sample <= samples; sample++) {
        console.log('isolated recovery sample', sample, 'of', samples, 'added jitter ms', jitterMs);
        gaps.push(await runScenario());
        await Promise.all(entries.splice(0).map((entry) => entry.context.close()));
        if (sample < samples) await new Promise((resolve) => setTimeout(resolve, 3000));
    }
    if (latency) {
        console.log('verified loopback proxy profile', latency.profile);
        assert(
            latency.profile.frames > 100 && latency.profile.maxAddedDelayMs === jitterMs + oneWayMs,
        );
    }
    if (samples > 1) {
        const sorted = gaps.toSorted((a, b) => a - b);
        const p95 = sorted[Math.ceil(sorted.length * 0.95) - 1];
        const max = sorted.at(-1);
        const limit = args.scenario === 'standby' ? 1000 : 2000;
        console.log(
            JSON.stringify({
                scenario: args.scenario,
                samples,
                jitterMs,
                oneWayMs,
                slowWitnessMs,
                p95,
                max,
                limit,
                commitReplies,
            }),
        );
        assert(p95 <= limit, 'p95 confirmed-stream gap exceeds ' + limit + ' ms');
    }
} catch (error) {
    console.error(
        'authority traces near test failure',
        JSON.stringify(entries.map(({ id, trace }) => ({ id, trace }))),
    );
    throw error;
} finally {
    await browser?.close();
    await latency?.close();
    await assets.close();
}

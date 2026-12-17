// Opt-in, isolated Preview only. No redirects to production or local multiplayer.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';
import { startLocalRelay } from '../server/local.js';
import { RAID_COMPATIBILITY } from '../src/raid/network-settings.js';
import { isolateMixedRendering } from './qa-multiplayer-paint.mjs';

const { values: args } = parseArgs({
    options: {
        commit: { type: 'string' },
        scenario: { type: 'string', default: 'baseline' },
        'browser-executable': { type: 'string' },
    },
});
assert.match(args.commit ?? '', /^[\da-f]{40}$/);
const PREVIEW = `https://gamekit-failover-${args.commit.slice(0, 8)}-bloom-soulmori-gamekit.byh-playground.workers.dev`;
assert(['baseline', 'standby', 'server'].includes(args.scenario));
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

const assets = await startLocalRelay({ port: 0 });
assets.setAvailable(false);
const entries = [];
let browser;

const fingerprintJson = (value) => {
    if (Array.isArray(value)) return '[' + value.map(fingerprintJson).join(',') + ']';
    if (value && typeof value === 'object')
        return (
            '{' +
            Object.keys(value)
                .sort()
                .map((key) => JSON.stringify(key) + ':' + fingerprintJson(value[key]))
                .join(',') +
            '}'
        );
    return JSON.stringify(value);
};

function observeAuthorityFrames(socket, trace) {
    const pending = new Map();
    const read = (payload) => {
        if (typeof payload !== 'string' || !payload.startsWith('{')) return null;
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
        if (message?.type !== 'raid-host-commit') return;
        if (pending.size >= 40) pending.delete(pending.keys().next().value);
        pending.set(message.id, {
            at: Date.now(),
            from: message.packet.fromTick,
            to: message.packet.toTick,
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
            });
        } else if (message?.type === 'raid-host-reply' && pending.has(message.id)) {
            const request = pending.get(message.id);
            pending.delete(message.id);
            note({
                kind: 'commit-ack',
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
            ![assets.url, PREVIEW].includes(url.origin),
        (route) => route.abort('blockedbyclient'),
    );
    await context.routeWebSocket(
        (url) => url.protocol !== 'wss:' || url.hostname !== new URL(PREVIEW).hostname,
        (socket) => socket.close({ code: 1008, reason: 'Isolated Preview only' }),
    );
    const page = await context.newPage();
    const errors = [];
    const previews = [];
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
        relay: PREVIEW + '/health',
    };
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    await page.goto(url.href, { waitUntil: 'domcontentloaded' });
    await page.locator('.main-play').click({ timeout: 45000 });
    const ready = await waitReady(page).catch(async (error) => {
        console.error('admission timeout', number, errors, trace, await readState(page));
        throw error;
    });
    const entry = Object.assign({ number, page, context, errors, previews, trace }, ready);
    painted();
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
    const match = await Promise.all(
        roster.map(({ page }) =>
            page.evaluate((cursor) => window.__soulmoriWorkerView.captureWindow(cursor, 12), from),
        ),
    );
    const maps = match.map((states) => new Map(states.map((state) => [state.simTick, state])));
    const common = [...maps[0].keys()].filter((tick) => maps.every((samples) => samples.has(tick)));
    assert(
        common.length >= 2,
        label +
            ': fewer than two retained common ticks, windows: ' +
            JSON.stringify(match.map((states) => states.map(({ simTick }) => simTick))),
    );
    for (const tick of common) {
        const states = maps.map((samples) => samples.get(tick));
        assert(
            states.every((state) =>
                seats.every((id) => state.players.some((seat) => seat.id === id)),
            ),
        );
        const digests = states.map((state) =>
            createHash('sha256').update(fingerprintJson(state)).digest('hex'),
        );
        assert.equal(new Set(digests).size, 1, label + ': divergent confirmed world at ' + tick);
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
    while (Date.now() - start < 7500) {
        const states = await Promise.all(roster.map(({ page }) => readState(page)));
        const current = states[0].authority;
        assert(
            states.every(({ authority }) => authority?.epoch === 0),
            'Healthy host changed before the forced exit: ' + JSON.stringify(states),
        );
        const standby = roster.findIndex(({ id }) => id === current?.standbyId);
        const ready =
            standby >= 0 &&
            states.every(
                ({ ready, authority, rtcPeers }, i) =>
                    ready &&
                    authority?.standbyId === current.standbyId &&
                    authority?.hostId === roster[0].id &&
                    (i === standby ||
                        i === 0 ||
                        (rtcPeers.includes(roster[standby].id) &&
                            states[standby].rtcPeers.includes(roster[i].id))),
            );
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
    throw Error('No sustained warm standby before forced outage: ' + JSON.stringify(states));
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
    const toClose = args.scenario === 'server' ? [primary, standby] : [primary];
    const survivors = roster.filter((entry) => !toClose.includes(entry));
    console.log(
        'pre-fault authority trace',
        JSON.stringify(toClose.map(({ trace }) => trace.slice(-10))),
    );
    console.log('forcing authority exit', args.scenario, current);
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
                        return hasExpectedHost ? Date.now() : false;
                    },
                    {
                        epoch: current.epoch,
                        roomId: current.roomId,
                        expectedHost: args.scenario === 'server' ? null : standby.id,
                    },
                    { timeout: 15000, polling: 100 },
                )
                .catch(async (error) => {
                    console.error('survivor on timeout', id, await readState(page), trace);
                    throw error;
                });
            const state = await waitReady(page);
            assert.equal(state.id, id, 'Surviving client was reseated');
            const assignment = await getAuthority(page);
            const resumedAt = await recoveredAt.jsonValue();
            return { ...assignment, recoveryMs: resumedAt - killedAt };
        }),
    );
    console.log(
        'observed per-client recovery ms',
        next.map(({ recoveryMs }) => recoveryMs),
    );
    assert.equal(
        new Set(next.map(({ roomId, epoch, hostId }) => JSON.stringify([roomId, epoch, hostId])))
            .size,
        1,
    );
    assert(
        (await compareConfirmed('same room after forced authority exit', survivors)) > beforeTick,
    );
    return survivors;
}

try {
    browser = await chromium.launch({
        executablePath: args['browser-executable'] ?? process.env.CHROMIUM_EXECUTABLE_PATH,
        args: [
            '--disable-background-timer-throttling',
            '--disable-renderer-backgrounding',
            '--disable-backgrounding-occluded-windows',
            '--enable-unsafe-swiftshader',
        ],
    });
    const roster = [];
    const initialCount = args.scenario === 'baseline' ? 4 : 5;
    for (let i = 0; i < initialCount; i++) roster.push(await openClient(i + 1));
    const firstTick = await compareConfirmed('starting roster confirmed', roster);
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

    const survivors =
        args.scenario === 'baseline' ? roster : await proveFailover(roster, firstTick);
    survivors.push(await openClient(initialCount + 1));
    const joinedTick = await compareConfirmed('late join shares confirmed state', survivors);
    await reconnect(survivors.at(-1));
    assert(
        (await compareConfirmed(
            'reload keeps same seat and confirms newer common tick',
            survivors,
        )) > joinedTick,
    );
    for (const entry of entries) {
        assert.deepEqual(entry.errors, []);
        assert(entry.previews.every((url) => new URL(url).hostname === new URL(PREVIEW).hostname));
    }
    console.log(
        'Passed stated Preview scenario only; rendering isolated, no boss completion or reward persistence exercised.',
    );
} finally {
    await browser?.close();
    await assets.close();
}

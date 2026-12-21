import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { isolateMixedRendering } from './qa-multiplayer-paint.mjs';
import { RAID_SNAPSHOT_INTERVAL_TICKS as interval } from '../src/raid/network-settings.js';
import { chromium } from 'playwright';
import { startLocalRelay } from '../server/local.js';

const site = await startLocalRelay({ port: 0 });
const relay = 'http://127.0.0.1:8791/health';
const browser = await chromium.launch({
    executablePath: process.env.PWA_CHROMIUM_EXECUTABLE || undefined,
    args: [
        ...(process.env.PWA_CHROMIUM_EXECUTABLE && process.platform === 'win32'
            ? ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist']
            : ['--enable-unsafe-swiftshader']),
        '--disable-renderer-backgrounding',
        '--disable-background-timer-throttling',
        '--disable-backgrounding-occluded-windows',
        '--allow-loopback-in-peer-connection',
        '--disable-features=WebRtcHideLocalIpsWithMdns',
    ],
});
const errors = [];

async function readProfile(page) {
    return page.evaluate(async () => {
        const { createProgressSave } = await import('/src/progression/storage.js');
        const save = createProgressSave(() => 42);
        await save.load();
        const profile = structuredClone(save.data);
        save.dispose();
        return profile;
    });
}

async function member(tier, occupied = false) {
    const page = await browser.newPage({
        viewport: { width: 500, height: 560 },
        serviceWorkers: 'block',
    });
    page.setDefaultTimeout(45000);
    page.on('pageerror', (error) => errors.push(error.message));
    const channels = [];
    page.on('websocket', (socket) => {
        const url = new URL(socket.url());
        if (url.pathname === '/multiplayer') {
            channels.push(url.searchParams.get('partyChannel'));
        }
    });
    // Only the embedding document is a fixture. Serve the SDK and game from the real app.
    const shell = site.url + '/qa-shell';
    await page.route(shell, (route) =>
        route.fulfill({
            contentType: 'text/html',
            body: '<!doctype html><body style="margin:0"></body>',
        }),
    );
    const checkPaint =
        process.env.SOULMORI_PARTY_NETWORK_ONLY === '1'
            ? await isolateMixedRendering(page, site.url)
            : null;
    await page.goto(shell);
    await page.evaluate(
        async ({ tier, occupied, relay }) => {
            const { createProgressSave } = await import('/src/progression/storage.js');
            const { beginProgressionRun } = await import('/src/progression/model.js');
            const save = createProgressSave(() => 42);
            await save.load();
            await save.update((p) => {
                p.clears.fill(1, 0, tier - 1);
                if (occupied) beginProgressionRun(p, 1, 'online');
            });
            save.dispose();
            const { hostCommunityGame, communityEntry } =
                await import('/src/vendor/community/bridge.js');
            const frame = document.createElement('iframe');
            frame.style.cssText = 'border:0;width:100vw;height:100vh';
            document.body.append(frame);
            window.bridge = hostCommunityGame({
                frame,
                origin: location.origin,
                onState(state, detail) {
                    window.phase = state;
                    window.detail = detail;
                },
                onReturn() {
                    window.phase = 'returned';
                },
            });
            const src = new URL('/', location.origin);
            src.searchParams.set('debug', '1');
            src.searchParams.set('relay', relay);
            frame.src = communityEntry(src);
            window.bridge.prepare();
        },
        { tier, occupied, relay },
    );
    await page.waitForFunction(() => window.phase === 'standby');
    const initial = await readProfile(page);
    return {
        page,
        initial,
        checkPaint,
        channels,
        activate: (key, slot) =>
            page.evaluate((party) => window.bridge.activate('multi', 'game', party), { key, slot }),
        async expect(phase) {
            await page.waitForFunction(() =>
                ['ready', 'returned', 'failed'].includes(window.phase),
            );
            const result = await page.evaluate(() => ({
                phase: window.phase,
                detail: window.detail,
            }));
            assert.equal(
                result.phase,
                phase,
                result.detail ??
                    'Unexpected SDK state ' + result.phase + ' on ' + channels.join(','),
            );
        },
    };
}

async function cancellation() {
    const [first, second] = await Promise.all([member(3), member(2, true)]);
    try {
        const key = randomUUID();
        const pending = first.page.waitForEvent(
            'websocket',
            (socket) => new URL(socket.url()).pathname === '/party',
        );
        await first.activate(key, 0);
        const socket = await pending;
        const closed = socket.waitForEvent('close', { timeout: 10000 });
        await second.activate(key, 1);
        await second.expect('returned');
        await first.page.evaluate(() => window.bridge.close());
        await closed;
        for (const peer of [first, second]) {
            assert.deepEqual(peer.channels, []);
            assert.deepEqual(await readProfile(peer.page), peer.initial);
        }
        console.log(
            'Party cancellation before seat assignment preserves both profiles and the existing run',
        );
    } finally {
        await Promise.all([first.page.close(), second.page.close()]);
    }
}

async function play(existing = []) {
    const pair = await Promise.all([member(3), member(2)]);
    const key = randomUUID();
    await Promise.all(pair.map((peer, slot) => peer.activate(key, slot)));
    await Promise.all(pair.map((peer) => peer.expect('ready')));
    for (const member of pair) member.checkPaint?.();
    const [a, b] = pair;
    assert.equal(a.channels.length, 1);
    assert.match(a.channels[0], /^mesh-raid-2-/);
    assert.deepEqual(b.channels, a.channels);
    const members = [...existing, ...pair];
    if (existing.length) assert.deepEqual(existing[0].channels, a.channels);
    const seats = await Promise.all(
        members.map(async ({ page }) => {
            const profile = await readProfile(page);
            assert.equal(profile.run.tier, 2);
            assert.equal(profile.run.mode, 'online');
            return page.evaluate((id) => {
                const worker = document.querySelector('iframe').contentWindow.__soulmoriWorkerView;
                const session = JSON.parse(sessionStorage.getItem('soulmori-raid-session:' + id));
                return {
                    channel: session.channel,
                    player: worker.playerId,
                };
            }, profile.run.id);
        }),
    );
    const ids = seats.map((s) => s.player).sort();
    assert.equal(new Set(ids).size, members.length);
    assert.ok(seats.every((s) => s.channel === a.channels[0] && s.player));
    // A Worker may apply several seals per frame. Only compare an exact boundary
    // when everyone captured it; never ignore a real roster mismatch.
    let tick;
    for (let attempt = 0; attempt < 4; attempt++) {
        const now = await Promise.all(
            members.map(({ page }) =>
                page.evaluate(() => {
                    const view =
                        document.querySelector('iframe').contentWindow.__soulmoriWorkerView;
                    return Math.max(view.tick, view.confirmedTick);
                }),
            ),
        );
        // Confirmed checkpoints are retained only at the shared rollback cadence.
        const target = (Math.ceil(Math.max(...now) / interval) + 15 + attempt * 4) * interval;
        const rosters = await Promise.all(
            members.map(({ page }) =>
                page.evaluate(async (tick) => {
                    const worker =
                        document.querySelector('iframe').contentWindow.__soulmoriWorkerView;
                    const row = await worker.capture(tick);
                    return row?.state.players.map((p) => p.id).sort();
                }, target),
            ),
        );
        console.log('Requested confirmed boundary', target, 'captured', rosters.map(Boolean));
        for (const roster of rosters) if (roster) assert.deepEqual(roster, ids);
        if (rosters.every(Boolean)) {
            tick = target;
            break;
        }
    }
    assert.ok(tick, 'No common confirmed Worker snapshot');
    console.log(
        'Community iframes confirmed one Mesh channel and all players',
        members.length,
        a.channels[0],
        tick,
    );
    return members;
}
try {
    await cancellation();
    const first = await play();
    await play(first);
    assert.deepEqual(errors, []);
} finally {
    await browser.close();
    await site.close();
}

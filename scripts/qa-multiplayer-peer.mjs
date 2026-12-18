import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { isolateMixedRendering } from './qa-multiplayer-paint.mjs';
import { RAID_SNAPSHOT_INTERVAL_TICKS } from '../src/raid/network-settings.js';

const capturesTimeout = 18_000;
const readyTimeout = 45_000;
const movementKeys = [
    { key: 'a', axis: 'x', sign: -1 },
    { key: 'w', axis: 'y', sign: -1 },
    { key: 'd', axis: 'x', sign: 1 },
    { key: 's', axis: 'y', sign: 1 },
];

function playUrl(
    origin,
    relay,
    fullRender,
    browserStarPreview,
    browserStarEscape,
    meshPreview,
    meshClock,
) {
    const url = new URL('/', origin);
    assert.equal(url.hostname, '127.0.0.1');
    url.searchParams.set('debug', '1');
    url.searchParams.set('preview', '0');
    if (browserStarPreview) url.searchParams.set('browserStar', 'preview');
    if (browserStarEscape) url.searchParams.set('browserStar', 'wss');
    if (meshPreview) url.searchParams.set('browserStar', 'mesh-preview');
    if (meshClock) url.searchParams.set('meshClock', '1');
    if (!fullRender) url.searchParams.set('qaGraphics', '1');
    const health = new URL('/health', relay);
    assert.equal(health.hostname, '127.0.0.1');
    url.searchParams.set('relay', health.href);
    return url.href;
}

async function waitReady(page, label) {
    try {
        await page.waitForFunction(
            () => {
                const worker = window.__soulmoriWorkerView;
                if (worker) return worker.ready && worker.player;
                const online = window.__soulmoriOnline;
                return (
                    online?.ready &&
                    online.checkpoint().players.some((p) => p.id === online.playerId)
                );
            },
            null,
            { timeout: readyTimeout, polling: 100 },
        );
    } catch (error) {
        const reason = await page
            .evaluate(() => ({
                mode: document.querySelector('#raid-mode')?.textContent,
                loading: document.querySelector('#loading')?.textContent?.trim(),
                closeCode: window.__soulmoriOnline?.lastClose?.code,
            }))
            .catch(() => null);
        throw Error(label + ' could not join the local raid: ' + JSON.stringify(reason), {
            cause: error,
        });
    }
}

async function readSeatMotion(page) {
    return page.evaluate(() => {
        if (window.__soulmoriWorkerView) return window.__soulmoriWorkerView.player ?? {};
        const online = window.__soulmoriOnline;
        const state = online.checkpoint();
        const seat = state.players.find((p) => p.id === online.playerId);
        const body = state.units.find((unit) => unit.id === seat?.unitId);
        return { position: body?.poses.root.position ?? null, participant: seat?.participant };
    });
}

async function holdMovement(page, { key, axis, sign }, start) {
    await page.keyboard.down(key);
    try {
        const end = Date.now() + 2800;
        while (Date.now() < end) {
            await delay(120);
            const { position, participant } = await readSeatMotion(page);
            // A knockback or spawn shift alone must not count as keyboard movement.
            if (!position || !(sign * (participant[axis] - 128) > 30)) continue;
            const distance = Math.hypot(position[0] - start[0], position[2] - start[2]);
            if (distance > 0.7) return distance;
        }
        return 0;
    } finally {
        await page.keyboard.up(key);
    }
}

async function driveMovement(page) {
    await page.bringToFront();
    const canvas = page.locator('#canvas-container canvas');
    await canvas.focus();
    for (const key of movementKeys) {
        const { position } = await readSeatMotion(page);
        if (!position) break;
        const distance = await holdMovement(page, key, position);
        if (distance) return distance;
    }
    return 0;
}

async function captureExact(page, target) {
    const worker = await page.evaluate(() => Boolean(window.__soulmoriWorkerView));
    if (worker) return page.evaluate((tick) => window.__soulmoriWorkerView.capture(tick), target);
    const scheduled = await page.evaluate((tick) => {
        const online = window.__soulmoriOnline;
        if (online.tick >= tick || online.confirmedTick >= tick) return false;
        online.captureAt(tick);
        return true;
    }, target);
    if (!scheduled) return null;
    await page.waitForFunction(
        (tick) => {
            const online = window.__soulmoriOnline;
            return online.capturedCheckpoint || online.confirmedTick > tick;
        },
        target,
        { polling: 80, timeout: capturesTimeout },
    );
    const state = await page.evaluate(() => window.__soulmoriOnline.capturedCheckpoint);
    return state ? { tick: state.simTick, state } : null;
}

export function soulmoriPeer({
    page,
    label,
    origin,
    relay,
    fullRender,
    networkOnly = false,
    browserStarPreview = false,
    browserStarEscape = false,
    meshPreview = false,
    meshClock = false,
}) {
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    return {
        async open() {
            const checkPaint = networkOnly ? await isolateMixedRendering(page, origin) : null;
            await page.goto(
                playUrl(
                    origin,
                    relay,
                    fullRender,
                    browserStarPreview,
                    browserStarEscape,
                    meshPreview,
                    meshClock,
                ),
                {
                    waitUntil: 'domcontentloaded',
                },
            );
            await page.locator('.main-play').click({ timeout: readyTimeout });
            await waitReady(page, label);
            checkPaint?.();
        },
        seat: () =>
            page.evaluate(() => (window.__soulmoriWorkerView ?? window.__soulmoriOnline).playerId),
        async waitForRoster(seats) {
            if (await page.evaluate(() => Boolean(window.__soulmoriWorkerView))) {
                for (let attempt = 0; attempt < 3; attempt++) {
                    const target = (await this.currentTick()) + RAID_SNAPSHOT_INTERVAL_TICKS * 10;
                    const sample = await captureExact(page, target);
                    if (
                        sample &&
                        sample.state.players.length === seats.length &&
                        seats.every((id) => sample.state.players.some((p) => p.id === id))
                    )
                        return;
                }
                throw Error(label + ' did not synchronize the expected worker roster');
            }
            await page.waitForFunction(
                (expected) => {
                    const online = window.__soulmoriOnline;
                    if (!online?.ready) return false;
                    const actual = online.checkpoint().players.map((p) => p.id);
                    return (
                        actual.length === expected.length &&
                        expected.every((id) => actual.includes(id))
                    );
                },
                seats,
                { polling: 100, timeout: readyTimeout },
            );
        },
        move: () => driveMovement(page),
        async currentTick() {
            const tick = await page.evaluate(() => {
                const online = window.__soulmoriWorkerView ?? window.__soulmoriOnline;
                return Math.max(online.tick, online.confirmedTick);
            });
            // Exported confirmed snapshots are anchored to this cadence.
            return Math.ceil(tick / RAID_SNAPSHOT_INTERVAL_TICKS) * RAID_SNAPSHOT_INTERVAL_TICKS;
        },
        capture: (target) => captureExact(page, target),
        async reconnect() {
            await page.reload({ waitUntil: 'domcontentloaded' });
            await waitReady(page, label);
        },
        async checkErrors() {
            assert.deepEqual(errors, [], label + ' page had runtime errors');
        },
    };
}

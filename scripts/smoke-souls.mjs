// Run with node scripts/smoke-souls.mjs after installing Playwright Chromium.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { startLocalRelay } from '../server/local.js';
import { time } from '../src/raid/rules.js';

const relay = await startLocalRelay({ port: 0 });
relay.setAvailable(false);
let browser;
try {
    browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.on('pageerror', (error) => console.error(error));
    const query = new URLSearchParams({ debug: 1, manual: 1, relay: relay.url + '/health' });
    await page.goto(relay.url + '/?' + query);
    await page.locator('.main-play').click();
    await page.waitForFunction(() => window.__soulmoriCapture);
    const result = await page.evaluate(async () => {
        const { createRaidCheckpointCodec } = await import('/src/raid/checkpoint.js');
        const { time, DUNGEON } = await import('/src/raid/rules.js');
        const game = window.__soulmoriCapture;
        const codec = createRaidCheckpointCodec(game.checkpoint);
        const soul = () => game.checkpoint().units.find((u) => u.isUserSoul);
        // Isolate natural expiry from attacks and keep the owner outside the pickup radius.
        const initial = game.checkpoint();
        initial.boss.fields.state = 'DOWN';
        initial.boss.fields.downTimer = time.start(60_000);
        initial.boss.action = null;
        game.restore(initial);
        game.hitPlayer('local', 1000);
        const flight = soul().fields.soulRemaining;
        const bars = () =>
            Array.from(document.querySelectorAll('.soul-timer:not([hidden])'), (track) => ({
                width: track.clientWidth,
                filled: track.firstElementChild.offsetWidth,
                tone: track.dataset.tone,
                top: track.getBoundingClientRect().top,
            }));
        const lifecycle = { flight: bars() };
        const land = () => {
            for (let i = 0; i < 3 && soul().fields.emergence; i++)
                game.step(Math.ceil(time.remainingMs(soul().fields.emergence) / time.stepMs));
            return soul().fields.soulRemaining;
        };
        const start = land();
        const original = game.checkpoint();
        const landed = structuredClone(original);
        const actor = landed.units.find((u) => u.isUserSoul);
        // Keep the timer in view irrespective of the landing chosen by the AI.
        actor.poses.root.position = [0, 0, 6];
        game.restore(landed);
        lifecycle.full = bars();
        actor.fields.soulRemaining = time.start(5000);
        game.restore(landed);
        lifecycle.half = bars();
        const other = structuredClone(actor);
        other.id = landed.nextUnitId++;
        other.fields.soulRemaining = time.start(2000);
        landed.units.push(other);
        game.restore(landed);
        lifecycle.pair = bars();
        game.join('ally', undefined, -8, 0);
        const teammates = game.checkpoint();
        const ally = teammates.players.find((p) => p.id === 'ally');
        const allySoul = teammates.units.find((u) => u.id === other.id);
        allySoul.ownerId = ally.unitId;
        allySoul.fields.soulRemaining = time.start(8000);
        game.restore(teammates);
        lifecycle.teammates = bars();
        game.restore(original);
        const waitForOwner = Math.max(
            0,
            time.ceilTicks(DUNGEON.reviveMs) - game.checkpoint().simTick,
        );
        game.step(waitForOwner);
        const setup = game.checkpoint();
        const owner = setup.units.find((u) => u.isPlayer);
        owner.poses.root.position = [18, 0, -18];
        // A valid hit still ends the soul's active period early.
        const hit = structuredClone(setup);
        hit.boss.fields.state = 'PATTERN';
        hit.boss.action = {
            kind: 'SLAM',
            phase: 'ACTIVE',
            clock: time.start(1),
            yaw: 0,
            id: ++hit.castSequence,
            rising: false,
            landed: false,
            origin: hit.boss.poses.root.position,
            point: hit.units.find((u) => u.isUserSoul).poses.root.position,
            hitIds: [],
            bolt: null,
        };
        game.restore(hit);
        game.step(1);
        const struck = game.checkpoint().wisps;
        lifecycle.struck = bars();
        game.restore(setup);
        game.step(299 - waitForOwner);
        const before = soul();
        const rollback = codec.load(codec.save());
        game.step(1);
        const expired = game.checkpoint();
        lifecycle.expired = bars();
        game.restore(rollback);
        game.step(1);
        const replay = game.checkpoint();
        game.step(60);
        const rescue = game.checkpoint();
        const remainingWisps = rescue.wisps.length;
        const [x, , z] = rescue.wisps[0].position;
        // A teammate can rescue the original soul without inheriting its ownership.
        game.join('rescuer', undefined, x, z);
        game.step(1);
        const restored = land();
        const recovered = game.checkpoint();
        recovered.units.find((u) => u.isUserSoul).poses.root.position = [0, 0, 6];
        game.restore(recovered);
        lifecycle.recovered = bars();
        return {
            lifecycle,
            flight,
            start,
            struck,
            before,
            expired,
            replay,
            remainingWisps,
            restored,
            recovered: soul(),
            count: game.checkpoint().wisps.length,
        };
    });
    const { flight, full, half, pair, struck, expired } = result.lifecycle;
    assert.deepEqual(flight, []);
    assert.equal(full.length, 1);
    assert.equal(full[0].filled, full[0].width);
    assert.equal(full[0].tone, 'mine');
    assert.equal(half[0].filled, Math.round(full[0].width / 2));
    assert.equal(pair.length, 2);
    assert.equal(pair[1].tone, 'ending');
    assert.ok(Math.abs(pair[0].top - pair[1].top) >= 6);
    assert.deepEqual(
        result.lifecycle.teammates.map((b) => b.tone),
        ['mine', 'ally'],
    );
    assert.equal(result.lifecycle.recovered.length, 1);
    assert.equal(result.lifecycle.recovered[0].filled, full[0].width);
    assert.deepEqual(struck, []);
    assert.deepEqual(expired, []);
    assert.equal(result.flight, 0);
    assert.equal(result.start, time.start(10_000));
    assert.equal(result.struck.length, 1);
    assert.equal(result.struck[0].soulId, result.before.id);
    assert.equal(result.before.fields.hp, 1);
    assert.equal(time.remainingMs(result.before.fields.soulRemaining), time.stepMs);
    assert.equal(result.expired.wisps.length, 1);
    assert.equal(result.expired.wisps[0].soulId, result.before.id);
    assert.deepEqual(result.replay.wisps, result.expired.wisps);
    assert.equal(result.remainingWisps, 1);
    assert.equal(result.recovered.id, result.before.id);
    assert.equal(result.recovered.ownerId, result.before.ownerId);
    assert.equal(result.recovered.fields.hp, 1);
    assert.equal(result.restored, result.start);
    assert.equal(result.count, 0);
    console.log(
        'Soul active for 300 ticks, rollback expiry identical, rescued with full duration.',
    );
} finally {
    await browser?.close();
    await relay.close();
}

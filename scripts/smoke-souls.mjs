// Run with node scripts/smoke-souls.mjs after installing Playwright Chromium.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { startLocalRelay } from '../server/local.js';
import { time } from '../src/raid/simulation/rules.js';

const relay = await startLocalRelay({ port: 0 });
relay.setAvailable(false);
let browser;
try {
    browser = await chromium.launch(
        process.env.SOULMORI_CHROME
            ? {
                  channel: 'chrome',
                  args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'],
              }
            : { args: ['--enable-unsafe-swiftshader'] },
    );
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route(relay.url + '/pwa/icon-192.png', (route) =>
        route.fulfill({ path: join(import.meta.dirname, '../pwa/icon-192.png') }),
    );
    const query = new URLSearchParams({ debug: 1, manual: 1, relay: relay.url + '/health' });
    await page.goto(relay.url + '/?' + query);
    await page.locator('.main-play').click();
    await page.waitForFunction(() => window.__soulmoriCapture);
    const result = await page.evaluate(async () => {
        const { createRaidCheckpointCodec } = await import('/src/raid/checkpoint.js');
        const { time, DUNGEON } = await import('/src/raid/simulation/rules.js');
        const game = window.__soulmoriCapture;
        const codec = createRaidCheckpointCodec(game.checkpoint);
        const soul = () => game.checkpoint().units.find((u) => u.isUserSoul);
        // Isolate natural expiry from attacks and keep the owner outside the pickup radius.
        const initial = game.checkpoint();
        // Use the boss room so dungeon mobs cannot interrupt the isolated timer and pickup.
        const { BOSS_DEPTH } = await import('/src/dungeon/simulation/route.js');
        initial.dungeon.route.path = Array(BOSS_DEPTH - 1).fill(0);
        initial.dungeon.mobs = [];
        initial.dungeon.bolts = [];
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
                owner: track.dataset.owner,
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
        game.step(time.ceilTicks(time.remainingMs(soul().fields.soulRemaining)) - 1);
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
        // Isolate pickup from natural landing drift. Keep the ally closer than the owner.
        game.join('ally', undefined, -4, 9);
        const stationary = game.checkpoint();
        stationary.wisps[0].position = [0, 0.75, 9];
        stationary.wisps[0].vel = [0, 0, 0];
        const guide = () => document.getElementById('raid-guide').textContent;
        const body = (state, id) =>
            state.units.find((u) => u.id === state.players.find((p) => p.id === id).unitId);
        game.restore(stationary);
        game.step(4);
        const allyNearby = game.checkpoint().wisps;
        const ownerGuide = guide();
        const marker = () => document.querySelector('.soul-drop:not([hidden])')?.textContent;
        lifecycle.ownMarker = marker();
        const onTop = structuredClone(stationary);
        body(onTop, 'ally').poses.root.position = [0, 0, 9];
        const allyView = structuredClone(onTop);
        // Switch local perspective without changing which unit owns the fallen soul.
        const [self, otherPlayer] = allyView.players;
        [self.id, otherPlayer.id] = [otherPlayer.id, self.id];
        game.restore(allyView);
        game.step(3);
        const allyGuide = guide();
        lifecycle.allyMarker = marker();
        const allyStanding = game.checkpoint().wisps;
        const offline = structuredClone(onTop);
        body(offline, 'local').fields.offline = true;
        body(offline, 'local').poses.root.position = [1, 0, 9];
        game.restore(offline);
        game.step(3);
        const disconnected = game.checkpoint().wisps;
        const close = structuredClone(onTop);
        body(close, 'local').poses.root.position = [4, 0, 9];
        game.restore(close);
        game.hitPlayer('local', 1000);
        game.step(3);
        const deadOwner = game.checkpoint().wisps.find((w) => w.soulId === before.id);
        game.restore(close);
        game.step(1);
        const pulled = game.checkpoint().wisps[0];
        const midPull = codec.save();
        game.step(10);
        const collected = soul();
        game.restore(codec.load(midPull));
        game.step(10);
        const collectedAgain = soul();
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
            stationary: stationary.wisps,
            allyNearby,
            allyStanding,
            ownerGuide,
            allyGuide,
            disconnected,
            deadOwner,
            pulled,
            collected,
            collectedAgain,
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
    assert.deepEqual(
        result.lifecycle.teammates.map((b) => b.owner),
        ['◆', '1'],
    );
    assert.equal(result.lifecycle.ownMarker, '◆');
    assert.match(result.lifecycle.allyMarker, /^[0-9]+$/);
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
    assert.deepEqual(result.allyNearby, result.stationary, 'a nearby teammate cannot pull a wisp');
    assert.deepEqual(
        result.allyStanding,
        result.stationary,
        'a teammate cannot collect it on contact',
    );
    assert.match(result.ownerGuide, /회수/);
    assert.doesNotMatch(result.allyGuide, /회수/);
    assert.deepEqual(result.disconnected, result.stationary, 'offline owner cannot collect');
    assert.deepEqual(result.deadOwner, result.stationary[0], 'a reviving owner cannot attract');
    assert.ok(
        result.pulled.position[0] > 0 && result.pulled.position[0] < 4,
        'wisp moves toward the owner',
    );
    assert.deepEqual(result.collectedAgain, result.collected);
    assert.equal(result.collected.fields.hp, 1);
    assert.deepEqual(errors, []);
    assert.equal(result.recovered.id, result.before.id);
    assert.equal(result.recovered.ownerId, result.before.ownerId);
    assert.equal(result.recovered.fields.hp, 1);
    assert.equal(result.restored, result.start);
    assert.equal(result.count, 0);
    console.log(
        'Soul active for 10 seconds. Owner-only guidance, attraction, collection and rollback passed.',
    );
} finally {
    await browser?.close();
    await relay.close();
}

// SOULMORI_CHROME=1 node scripts/smoke-rescue.mjs
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { startLocalRelay } from '../server/local.js';

const output = join(tmpdir(), 'soulmori-rescue');
await mkdir(output, { recursive: true });
const relay = await startLocalRelay({ port: 0 });
relay.setAvailable(false);
const query = new URLSearchParams({
    scene: 'R4',
    tier: 6, // Keep the target alive through three full life cycles.
    debug: 1,
    manual: 1,
    relay: relay.url + '/health',
});
const url = relay.url + '/?' + query;

// Disable only boss attacks. Use real participant deaths, respawns and fixed ticks.
async function prepare() {
    const { time, DUNGEON } = await import('/src/raid/simulation/rules.js');
    const { createRaidCheckpointCodec } = await import('/src/raid/checkpoint.js');
    const game = window.__soulmoriCapture;
    const codec = createRaidCheckpointCodec(game.checkpoint);
    game.join('left', undefined, -8, 8);
    game.join('right', undefined, 8, 8);
    const start = game.checkpoint();
    start.boss.fields.state = 'DOWN';
    start.boss.fields.downTimer = time.start(60000);
    start.boss.action = null;
    start.players[1].nickname = '달빛';
    start.players[2].nickname = '바람';
    game.restore(start);
    const body = (state, id) =>
        state.units.find((u) => u.id === state.players.find((p) => p.id === id).unitId);
    const inspect = () => {
        const state = game.checkpoint();
        const local = body(state, 'local');
        const participant = state.players.find((p) => p.id === 'local').participant;
        return {
            status: state.raid.status,
            phase: participant.phase,
            revives: participant.revives,
            progress: participant.rescueTicks,
            hp: local.fields.hp,
            maxHp: local.fields.maxHp,
            protection: local.fields.impactProtection,
            souls: state.units
                .filter((u) => u.isUserSoul && u.ownerId === local.id)
                .map((u) => u.id),
        };
    };
    const moveHelpers = (near) => {
        const state = game.checkpoint();
        const [x, , z] = body(state, 'local').poses.root.position;
        const distance = near ? DUNGEON.rescueRadius * 0.55 : DUNGEON.rescueRadius + 1;
        body(state, 'left').poses.root.position = [x - distance, 0, z];
        body(state, 'right').poses.root.position = [x + distance, 0, z];
        game.restore(state);
    };
    const spendRevives = (ids) => {
        const history = [];
        for (let i = 0; i < DUNGEON.maxRevives; i++) {
            for (const id of ids) game.hitPlayer(id, 1000);
            const down = inspect();
            game.step(time.ceilTicks(DUNGEON.reviveMs) + time.ceilTicks(950));
            history.push({ down, up: inspect() });
        }
        return history;
    };
    const assets = () => {
        const state = game.checkpoint();
        return {
            souls: state.units.filter((u) => u.isUserSoul).map((u) => u.id),
            wisps: state.wisps.map((w) => w.soulId),
            arrows: state.arrows.map((a) => a.shooterId),
        };
    };
    // Make each participant leave a real wisp and launch a volley on the same tick.
    const primeSouls = () => {
        const state = game.checkpoint();
        for (const [id, side] of [
            ['local', 1],
            ['left', -1],
        ]) {
            const owner = body(state, id);
            const [expiring, archer] = state.units.filter(
                (u) =>
                    u.isUserSoul &&
                    u.ownerId === owner.id &&
                    u.fields.hp > 0 &&
                    !u.fields.emergence,
            );
            expiring.fields.soulRemaining = time.start(1);
            expiring.poses.root.position = [side * 10, 0, -6];
            archer.fields.shotCharge = time.start(archer.fields.attackIntervalMs);
            archer.poses.root.position = [side * 5, 0, 7];
        }
        game.restore(state);
        game.step(1);
    };
    // Exercise the actual area-hit loop, including any stale entries in its target list.
    function slam(snapshot, includeOwner) {
        const state = codec.load(snapshot);
        const owner = body(state, 'local');
        const soul = state.units.find(
            (u) => u.isUserSoul && u.ownerId === owner.id && u.fields.hp > 0 && !u.fields.emergence,
        );
        const point = [0, 0, 5];
        soul.poses.root.position = [1, 0, 5];
        owner.poses.root.position = includeOwner ? point : [0, 0, 16];
        state.boss.fields.state = 'PATTERN';
        state.boss.action = {
            kind: 'SLAM',
            phase: 'ACTIVE',
            clock: time.start(1),
            yaw: 0,
            id: ++state.castSequence,
            rising: false,
            landed: false,
            origin: state.boss.poses.root.position,
            point,
            hitIds: [],
            bolt: null,
        };
        game.restore(state);
        game.step(1);
        return { id: soul.id, phase: inspect().phase, assets: assets() };
    }
    const rescueSteps = time.ceilTicks(DUNGEON.rescueMs);
    const fullProgress = time.ceilTicks(DUNGEON.rescueDecayMs);
    window.rescueTest = {
        halfSteps: rescueSteps / 2,
        slam,
        game,
        codec,
        inspect,
        moveHelpers,
        spendRevives,
        start,
        assets,
        primeSouls,
    };
    return {
        limit: time.ceilTicks(DUNGEON.raidLimitMs),
        result: time.ceilTicks(DUNGEON.resultDelayMs),
        wipe: time.ceilTicks(2600),
        timeout: time.ceilTicks(1800),
        cap: DUNGEON.maxRevives,
        fullProgress,
        progressPerStep: fullProgress / rescueSteps,
        protection: time.start(950),
    };
}

async function checkRescue(page, rules) {
    const down = await page.evaluate(() => {
        const { game, codec, spendRevives, inspect, moveHelpers, primeSouls, assets } =
            window.rescueTest;
        const history = spendRevives(['local', 'left']);
        moveHelpers(false);
        primeSouls();
        const before = inspect();
        const loaded = assets();
        const prior = codec.save().slice();
        game.hitPlayer('local', 1000);
        const removed = assets();
        const eliminated = codec.save().slice();
        game.restore(codec.load(prior));
        const rewound = assets();
        game.hitPlayer('local', 1000);
        const replayed = assets();
        const control = window.rescueTest.slam(prior, false);
        const overlap = window.rescueTest.slam(prior, true);
        game.restore(codec.load(eliminated));
        const restored = assets();
        game.step(1, [255, 128, 1]);
        const { x, y } = game.checkpoint().players.find((p) => p.id === 'local').participant;
        return {
            before,
            history,
            loaded,
            removed,
            rewound,
            replayed,
            control,
            overlap,
            restored,
            after: inspect(),
            input: [x, y],
            dash: game.snapshot().participants.find((p) => p.id === 'local').dashing,
        };
    });
    assert.equal(rules.cap, 5);
    assert.equal(down.before.phase, 'alive');
    assert.equal(down.before.revives, 0);
    assert.equal(new Set(down.before.souls).size, rules.cap);
    assert.equal(down.before.souls.length, rules.cap);
    assert.equal(down.after.status, 'playing');
    assert.equal(down.after.phase, 'eliminated');
    assert.equal(down.after.progress, 0);
    assert.deepEqual(down.input, [128, 128]);
    assert.equal(down.dash, false);
    assert.deepEqual(down.after.souls, []);
    const mine = new Set(down.before.souls);
    const others = new Set(down.loaded.souls.filter((id) => !mine.has(id)));
    assert.equal(others.size, rules.cap);
    for (const key of ['souls', 'wisps', 'arrows']) {
        assert.ok(
            down.loaded[key].some((id) => mine.has(id)),
            'missing local ' + key,
        );
        assert.ok(
            down.loaded[key].some((id) => others.has(id)),
            'missing allied ' + key,
        );
        assert.deepEqual(
            down.removed[key],
            down.loaded[key].filter((id) => !mine.has(id)),
            key,
        );
    }
    assert.deepEqual(down.rewound, down.loaded);
    assert.deepEqual(down.replayed, down.removed);
    assert.deepEqual(down.restored, down.removed);
    assert.equal(down.control.phase, 'alive');
    assert.ok(
        down.control.assets.wisps.includes(down.control.id),
        'slam must hit the exposed soul',
    );
    assert.equal(down.overlap.id, down.control.id);
    assert.equal(down.overlap.phase, 'eliminated');
    for (const ids of Object.values(down.overlap.assets)) {
        assert.ok(
            !ids.some((id) => mine.has(id)),
            'same-tick slam left orphaned units, wisps or arrows',
        );
    }
    const retired = new Set();
    function checkCycle(history) {
        assert.equal(history.length, rules.cap);
        const ids = history.at(-1).up.souls;
        assert.equal(new Set(ids).size, rules.cap);
        for (const id of ids) {
            assert.ok(!retired.has(id) && !others.has(id), 'new cycle reused a soul ID');
            retired.add(id);
        }
        for (const [i, { down: fallen, up }] of history.entries()) {
            assert.equal(fallen.phase, 'reviving');
            assert.equal(up.phase, 'alive');
            for (const state of [fallen, up]) {
                assert.equal(state.status, 'playing');
                assert.equal(state.revives, rules.cap - 1 - i);
                assert.deepEqual(state.souls, ids.slice(0, i + 1));
            }
        }
    }
    checkCycle(down.history);
    const spectator = page.locator('#spectator-panel');
    const controls = page.locator('#mobile-controls');
    const exit = page.locator('#raid-exit');
    assert.ok(await spectator.isVisible());
    assert.ok(await controls.isHidden());
    assert.ok(await page.locator('.bottom-bar').isHidden());
    assert.ok((await exit.isVisible()) && (await exit.isEnabled()));
    const target = page.locator('#spectator-name');
    const previous = await target.textContent();
    await page.locator('#spectator-next').click();
    await page.evaluate(() => window.__soulmoriCapture.step(1));
    assert.notEqual(await target.textContent(), previous);
    // No living helper is in range. Place an allied AI soul directly on the beacon.
    const aiOnly = await page.evaluate(() => {
        const { game, inspect } = window.rescueTest;
        const original = game.checkpoint();
        const aiState = structuredClone(original);
        const [mine, ally] = aiState.players;
        const origin = aiState.units.find((u) => u.id === mine.unitId).vectors.deathOrigin;
        const soul = aiState.units.find(
            (u) =>
                u.isUserSoul && u.ownerId === ally.unitId && u.fields.hp > 0 && !u.fields.emergence,
        );
        soul.poses.root.position = [...origin];
        game.restore(aiState);
        game.step(1);
        const progress = inspect().progress;
        game.restore(original);
        return progress;
    });
    assert.equal(aiOnly, 0, 'AI souls cannot rescue a fallen player');
    const half = await page.evaluate(() => {
        const test = window.rescueTest;
        test.moveHelpers(true);
        test.game.step(test.halfSteps);
        test.half = test.codec.save();
        return test.inspect();
    });
    assert.equal(half.progress, rules.fullProgress / 2, 'two helpers must not double the rate');
    assert.equal(await page.locator('#rescue-percent').textContent(), '50%');
    const ghost = page.locator('.main-soul[data-owner="mine"]:not([hidden])');
    assert.ok(await ghost.locator('.main-soul-flag').isVisible());
    assert.equal(
        await ghost.locator('.main-soul-progress > i').evaluate((el) => el.style.transform),
        'scaleX(0.5)',
    );
    await page.screenshot({ path: join(output, 'spectating.png') });
    // View the same checkpoint as the helper, preserving body and soul unit IDs.
    await page.evaluate(() => {
        const { game, codec, half } = window.rescueTest;
        const view = codec.load(half);
        const mine = view.players.find((p) => p.id === 'local');
        const helper = view.players.find((p) => p.id === 'left');
        mine.id = 'left';
        helper.id = 'local';
        game.restore(view);
    });
    assert.ok(
        await page
            .locator('.main-soul[data-owner="ally"][data-near="true"] .main-soul-flag')
            .isVisible(),
    );
    assert.ok(await controls.isVisible());
    await page.screenshot({ path: join(output, 'helper.png') });
    // The last helper disconnects while standing in range. An outside ally remains to watch.
    const offline = await page.evaluate(() => {
        const { game, codec, half, inspect } = window.rescueTest;
        const state = codec.load(half);
        const helper = state.players.find((p) => p.id === 'left');
        const remote = state.players.find((p) => p.id === 'right');
        state.units.find((u) => u.id === helper.unitId).fields.offline = true;
        state.units.find((u) => u.id === remote.unitId).poses.root.position = [12, 0, 8];
        game.restore(state);
        game.step(10);
        return inspect();
    });
    assert.equal(offline.progress, half.progress - 10);
    assert.equal(offline.status, 'playing');
    assert.ok(await page.locator('#spectator-next').isHidden());
    const result = await page.evaluate(() => {
        const { game, codec, half, moveHelpers, inspect } = window.rescueTest;
        game.restore(codec.load(half));
        moveHelpers(false);
        game.step(10);
        const decay = inspect().progress;
        moveHelpers(true);
        game.step(window.rescueTest.halfSteps + 1);
        const resumed = inspect();
        const replay = () => {
            game.restore(codec.load(half));
            game.step(window.rescueTest.halfSteps - 1);
            const penultimate = inspect();
            game.step(1);
            return { penultimate, returned: inspect() };
        };
        return { decay, resumed, first: replay(), again: replay() };
    });
    assert.equal(result.decay, half.progress - 10);
    assert.equal(result.resumed.phase, 'alive');
    assert.deepEqual(result.again, result.first);
    assert.equal(result.first.penultimate.progress, rules.fullProgress - rules.progressPerStep);
    assert.equal(result.first.penultimate.phase, 'eliminated');
    const returned = result.first.returned;
    assert.equal(returned.phase, 'alive');
    assert.equal(returned.hp, returned.maxHp);
    assert.equal(returned.revives, rules.cap);
    assert.equal(await page.locator('#life-count').textContent(), '5/5');
    assert.equal(returned.progress, 0);
    assert.equal(returned.protection, rules.protection);
    assert.deepEqual(returned.souls, []);
    assert.ok(await spectator.isHidden());
    assert.ok(await controls.isVisible());
    assert.equal(await ghost.count(), 0);
    await page.screenshot({ path: join(output, 'rescued.png') });
    // A rescue grants five more automatic revivals. The sixth defeat returns to spectating.
    for (const rescueAgain of [true, false]) {
        const cycle = await page.evaluate((rescueAgain) => {
            const { game, codec, inspect, moveHelpers, spendRevives } = window.rescueTest;
            game.hitPlayer('local', 1000);
            const protectedHp = inspect().hp;
            game.step(30);
            moveHelpers(false);
            const history = spendRevives(['local']);
            game.hitPlayer('local', 1000);
            const dead = inspect();
            if (!rescueAgain) {
                game.step(10);
                return { protectedHp, history, dead, waiting: inspect() };
            }
            moveHelpers(true);
            game.step(window.rescueTest.halfSteps);
            const saved = codec.save();
            game.step(window.rescueTest.halfSteps);
            const rescued = inspect();
            game.restore(codec.load(saved));
            game.step(window.rescueTest.halfSteps);
            return { protectedHp, history, dead, rescued, replay: inspect() };
        }, rescueAgain);
        assert.equal(cycle.protectedHp, returned.maxHp);
        checkCycle(cycle.history);
        assert.deepEqual(cycle.dead, down.after);
        if (rescueAgain) {
            assert.deepEqual(cycle.rescued, returned);
            assert.deepEqual(cycle.replay, returned);
        } else assert.deepEqual(cycle.waiting, down.after);
    }
    assert.ok(await spectator.isVisible());
    await exit.click();
    await page.locator('.main-play').waitFor();
    console.log(
        'Three 5+1 cycles, fresh soul IDs, final cleanup, allied assets and rollback passed.',
    );
}

async function checkTeamClear(page) {
    const waiting = await page.evaluate(() => {
        const { game, spendRevives, inspect } = window.rescueTest;
        spendRevives(['local']);
        game.hitPlayer('local', 1000);
        game.step(1);
        return inspect();
    });
    assert.equal(waiting.phase, 'eliminated');
    assert.ok(await page.locator('#spectator-panel').isVisible());
    const after = await page.evaluate(() => {
        const { game, inspect } = window.rescueTest;
        const nearVictory = game.checkpoint();
        nearVictory.boss.fields.hp = 1;
        game.restore(nearVictory);
        game.step(45);
        return inspect();
    });
    assert.equal(after.phase, 'eliminated');
    assert.equal(after.status, 'cleared');
    assert.equal(await page.locator('#raid-result').getAttribute('data-outcome'), 'cleared');
    assert.ok(await page.locator('#spectator-panel').isHidden());
}

async function checkWipe(page) {
    const result = await page.evaluate(() => {
        const { game, spendRevives } = window.rescueTest;
        spendRevives(['local', 'left', 'right']);
        game.hitPlayer('local', 1000);
        game.hitPlayer('left', 1000);
        const before = game.checkpoint().raid.status;
        game.hitPlayer('right', 1000);
        const { status, reason } = game.checkpoint().raid;
        return { before, status, reason };
    });
    assert.deepEqual(result, { before: 'playing', status: 'failed', reason: 'eliminated' });
}

async function checkTimeout(page, rules) {
    const before = await page.evaluate((limit) => {
        const { game, start } = window.rescueTest;
        const fixture = structuredClone(start);
        fixture.simTick = limit - 2;
        game.restore(fixture);
        return game.step(1);
    }, rules.limit);
    assert.equal(before.status, 'playing');
    assert.equal(await page.locator('#raid-timer').textContent(), '00:01');
    const after = await page.evaluate(() => {
        const { game } = window.rescueTest;
        game.step(1);
        const { simTick, raid } = game.checkpoint();
        return { tick: simTick, status: raid.status, reason: raid.reason };
    });
    assert.deepEqual(after, { tick: rules.limit, status: 'failed', reason: 'timeout' });
    assert.equal(await page.locator('#raid-timer').textContent(), '00:00');
}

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
    const page = await browser.newPage({
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        serviceWorkers: 'block',
    });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.stack || e.message));
    page.on('console', (msg) => {
        if (msg.type() === 'error') errors.push(msg.location().url + ' ' + msg.text());
    });
    await page.route(relay.url + '/pwa/icon-192.png', (route) =>
        route.fulfill({ path: join(import.meta.dirname, '../pwa/icon-192.png') }),
    );
    for (const test of [checkRescue, checkTeamClear, checkWipe, checkTimeout]) {
        await page.goto(url);
        await page.waitForFunction(
            () => window.__soulmoriCapture || document.querySelector('.load-back'),
        );
        assert.deepEqual(errors, []);
        const rules = await page.evaluate(prepare);
        await test(page, rules);
        if (test !== checkRescue) {
            await page.evaluate(
                (n) => window.__soulmoriCapture.step(n),
                (test === checkTimeout
                    ? rules.timeout
                    : test === checkWipe
                      ? rules.wipe
                      : rules.result) + 1,
            );
            assert.ok(await page.locator('#raid-result').isVisible());
            console.log(test.name, 'passed');
        }
        assert.deepEqual(errors, []);
    }
} finally {
    await browser?.close();
    await relay.close();
}

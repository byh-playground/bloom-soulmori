// SOULMORI_CHROME=1 node scripts/smoke-death.mjs
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { startLocalRelay } from '../server/local.js';
import { time, DUNGEON } from '../src/raid/simulation/rules.js';

const output = join(tmpdir(), 'soulmori-death');
await mkdir(output, { recursive: true });
const relay = await startLocalRelay({ port: 0 });
relay.setAvailable(false);
const query = new URLSearchParams({
    scene: 'R4',
    tier: 6,
    debug: 1,
    manual: 1,
    relay: relay.url + '/health',
});

// Suppress boss attacks while keeping the real damage, revive and renderer paths.
async function prepare(mode) {
    const game = window.__soulmoriCapture;
    const { createRaidCheckpointCodec } = await import('/src/raid/checkpoint.js');
    const { DUNGEON, time } = await import('/src/raid/simulation/rules.js');
    const codec = createRaidCheckpointCodec(game.checkpoint);
    if (mode === 'rescue') game.join('helper', undefined, -8, 8);
    const state = game.checkpoint();
    state.boss.fields.state = 'DOWN';
    state.boss.fields.downTimer = time.start(60000);
    state.boss.action = null;
    if (mode === 'timeout') state.simTick = time.ceilTicks(DUNGEON.raidLimitMs) - 1;
    game.restore(state);
    function inspect() {
        const cp = game.checkpoint();
        const local = cp.players.find((p) => p.id === 'local');
        const self = cp.units.find((u) => u.id === local.unitId);
        return {
            tick: cp.simTick,
            status: cp.raid.status,
            reason: cp.raid.reason,
            clock: cp.raid.resultClock,
            phase: local.participant.phase,
            revives: local.participant.revives,
            rescue: local.participant.rescueTicks,
            hp: self.fields.hp,
            deathTick: self.fields.deathTick,
            souls: cp.units
                .filter((u) => u.isUserSoul && u.ownerId === local.unitId)
                .map((u) => u.id),
            wisps: cp.wisps.map((w) => w.soulId),
            arrows: cp.arrows.map((a) => a.shooterId),
        };
    }
    window.deathTest = { game, inspect, codec, time, DUNGEON };
    if (mode === 'timeout') return inspect();
    game.hitPlayer('local', 1000);
    return inspect();
}

function spendLives() {
    const { game, inspect, codec, time, DUNGEON } = window.deathTest;
    for (let n = 1; n < 5; n++) {
        game.step(time.ceilTicks(950));
        game.hitPlayer('local', 1000);
        game.step(time.ceilTicks(800));
    }
    game.step(time.ceilTicks(950));
    const finalLife = game.checkpoint();
    const local = finalLife.players.find((p) => p.id === 'local');
    const helper = finalLife.players.find((p) => p.id === 'helper');
    finalLife.units.find((u) => u.id === local.unitId).poses.root.position = [0, 0, 9];
    if (helper) {
        helper.nickname = '달빛';
        finalLife.units.find((u) => u.id === helper.unitId).poses.root.position = [
            DUNGEON.rescueRadius / 2,
            0,
            9,
        ];
    }
    game.restore(finalLife);
    window.deathTest.before = codec.save().slice();
    return inspect();
}

async function step(page, n) {
    return page.evaluate((ticks) => {
        const { game, inspect } = window.deathTest;
        game.step(ticks);
        return inspect();
    }, n);
}

async function capture(page, prefix, tick) {
    const path = join(output, prefix + '-' + String(tick).padStart(2, '0') + '.png');
    await page.screenshot({ path, style: '#debug-stats{display:none!important}' });
}

async function checkRescue(page, prefix, ready, down, reduced) {
    const marker = page.locator('.main-soul[data-owner="mine"]:not([hidden])');
    assert.equal(down.status, 'playing');
    let elapsed = 0;
    for (const tick of [1, 8, 16, 24, 30, 42, 50, 59]) {
        const state = await step(page, tick - elapsed);
        elapsed = tick;
        assert.equal(state.phase, 'eliminated');
        assert.equal(state.rescue, tick * 10, 'rescue must advance during the return animation');
        assert.ok(await marker.locator('.main-soul-radius').isVisible());
        assert.ok(await marker.locator('.main-soul-progress').isVisible());
        const returning = await marker.evaluate((node) => node.classList.contains('returning'));
        assert.equal(returning, !reduced && time.tickToMs(tick) < 1650);
        if (tick === 30) {
            assert.equal(await page.locator('#rescue-percent').textContent(), '50%');
            await page.evaluate(() => {
                const test = window.deathTest;
                test.mid = test.codec.save().slice();
            });
        }
        await capture(page, prefix, tick);
    }
    const returned = await step(page, 1);
    assert.equal(returned.phase, 'alive');
    assert.equal(returned.revives, 5);
    assert.deepEqual(returned.souls, []);
    assert.equal(returned.hp, ready.hp);
    assert.equal(await marker.count(), 0);
    await capture(page, prefix, 60);
    // Rewind past elimination, repeat the lethal hit and reload both sides of the transition.
    const replay = await page.evaluate(() => {
        const { game, codec, before, post, mid, inspect } = window.deathTest;
        game.restore(codec.load(before));
        const ready = inspect();
        game.hitPlayer('local', 1000);
        const down = inspect();
        game.restore(codec.load(post));
        const restored = inspect();
        game.step(60);
        const first = inspect();
        game.restore(codec.load(mid));
        game.step(30);
        return { ready, down, restored, first, second: inspect() };
    });
    assert.deepEqual(replay, { ready, down, restored: down, first: returned, second: returned });
}

async function checkFinale(page, prefix, down, mode) {
    const delay = mode === 'timeout' ? 1800 : 2600;
    const ticks = time.ceilTicks(delay);
    const result = page.locator('#raid-result');
    let opacity = 0;
    assert.equal(down.status, 'failed');
    assert.equal(down.reason, mode);
    assert.equal(down.clock, time.start(delay));
    let elapsed = 0;
    for (const tick of [0, 9, 18, 30, 42, ticks - 1, ticks]) {
        const state = tick ? await step(page, tick - elapsed) : down;
        elapsed = tick;
        assert.equal(state.tick, down.tick, 'terminal presentation advanced the simulation');
        assert.equal(await result.isVisible(), tick === ticks, 'result timing at tick ' + tick);
        if (tick > 0 && tick < ticks) {
            const finale = page.locator('#raid-finale');
            assert.equal(await finale.getAttribute('data-ending'), mode);
            const next = await finale.evaluate((el) =>
                Number(getComputedStyle(el, '::before').opacity),
            );
            assert.ok(next > opacity && next <= 1, 'finale fade must advance with its clock');
            opacity = next;
        }
        await capture(page, prefix, tick);
    }
}

async function check(page, mode, reduced) {
    const prefix = (reduced ? 'reduced-' : '') + mode;
    await page.emulateMedia({ reducedMotion: reduced ? 'reduce' : 'no-preference' });
    await page.goto(relay.url + '/?' + query);
    await page.waitForFunction(
        () => window.__soulmoriCapture || document.querySelector('.load-back'),
    );
    assert.equal(
        await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches),
        reduced,
    );
    const setup = await page.evaluate(prepare, mode);
    if (mode === 'timeout') {
        assert.equal(setup.status, 'playing');
        assert.equal(setup.tick, time.ceilTicks(DUNGEON.raidLimitMs) - 1);
        await checkFinale(page, prefix, await step(page, 1), mode);
    } else {
        assert.equal(setup.phase, 'reviving');
        assert.equal(setup.tick, 0);
        let tick = 0;
        if (mode === 'rescue') {
            for (const frame of [5, 12, 19]) {
                await step(page, frame - tick);
                await capture(page, reduced ? 'reduced-ordinary' : 'ordinary', frame);
                tick = frame;
            }
        }
        const before = await step(page, time.ceilTicks(800) - 1 - tick);
        const after = await step(page, 1);
        const ready = await page.evaluate(spendLives);
        assert.equal(before.tick, time.ceilTicks(800) - 1);
        assert.equal(before.phase, 'reviving');
        assert.equal(after.tick, time.ceilTicks(800));
        assert.equal(after.phase, 'alive');
        assert.equal(after.revives, 4);
        assert.equal(after.souls.length, 1);
        assert.equal(ready.revives, 0);
        assert.equal(new Set(ready.souls).size, 5);
        // Manual ticks advance nine seconds before the prior CSS labels expire in real time.
        await page.locator('.comic-pop').first().waitFor({ state: 'detached' });
        const down = await page.evaluate(() => {
            const test = window.deathTest;
            test.game.hitPlayer('local', 1000);
            test.post = test.codec.save().slice();
            return test.inspect();
        });
        assert.equal(down.phase, 'eliminated');
        assert.equal(down.tick, ready.tick);
        assert.deepEqual(down.souls, []);
        assert.deepEqual(down.wisps, []);
        assert.ok(!down.arrows.some((id) => ready.souls.includes(id)));
        if (mode === 'rescue') await checkRescue(page, prefix, ready, down, reduced);
        else await checkFinale(page, prefix, down, mode);
    }
    console.log(prefix, 'passed');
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
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.stack || e.message));
    page.on('console', (msg) => {
        if (msg.type() === 'error') errors.push(msg.location().url + ' ' + msg.text());
    });
    await page.route(relay.url + '/pwa/icon-192.png', (route) =>
        route.fulfill({ path: join(import.meta.dirname, '../pwa/icon-192.png') }),
    );
    for (const reduced of [false, true]) {
        for (const mode of ['rescue', 'eliminated', 'timeout']) {
            await check(page, mode, reduced);
            assert.deepEqual(errors, []);
        }
    }
    console.log(output);
} finally {
    await browser?.close();
    await relay.close();
}

// Fixed end-to-end check: final-tick boss kill -> reveal -> shared pickup -> saved result.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { startLocalRelay } from '../server/local.js';

const relay = await startLocalRelay({ port: 0 });
relay.setAvailable(false);
let browser;
try {
    browser = await chromium.launch(
        process.env.SOULMORI_BROWSER
            ? { executablePath: process.env.SOULMORI_BROWSER, args: ['--use-angle=d3d11'] }
            : { args: ['--enable-unsafe-swiftshader'] },
    );
    const page = await browser.newPage({ viewport: { width: 960, height: 640 } });
    await page.addInitScript(() => {
        window.__warmResultProof = null;
        const observer = new MutationObserver(() => {
            const dialog = document.getElementById('raid-result');
            const loader = document.getElementById('loading');
            if (!loader?.classList.contains('preparing-raid') || dialog?.hidden !== false) return;
            window.__warmResultProof = {
                layout: dialog.getClientRects().length > 0,
                inert: dialog.inert,
                cover: !loader.hidden,
                focus: dialog.contains(document.activeElement),
            };
        });
        observer.observe(document, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ['hidden', 'class'],
        });
    });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route(relay.url + '/pwa/icon-192.png', (route) =>
        route.fulfill({ path: join(import.meta.dirname, '../pwa/icon-192.png') }),
    );
    const query = new URLSearchParams({
        debug: 1,
        manual: 1,
        preview: 0,
        relay: relay.url + '/health',
    });
    await page.goto(relay.url + '/?' + query);
    await page.locator('.main-play').click();
    await page.waitForFunction(() => window.__soulmoriCapture);
    assert.deepEqual(await page.evaluate(() => window.__warmResultProof), {
        layout: true,
        inert: true,
        cover: true,
        focus: false,
    });
    assert.equal(await page.locator('#raid-result').isVisible(), false);
    const result = await page.evaluate(async () => {
        const { BOSS_DEPTH } = await import('/src/dungeon/simulation/route.js');
        const { time, DUNGEON } = await import('/src/raid/simulation/rules.js');
        const game = window.__soulmoriCapture;
        game.join('ally', undefined, 12, 12);
        const before = game.checkpoint();
        const seat = before.players.find((p) => p.id === 'local');
        const body = before.units.find((u) => u.id === seat.unitId);
        const limit = time.ceilTicks(DUNGEON.raidLimitMs);
        before.simTick = limit - 1;
        before.dungeon.route.path = Array(BOSS_DEPTH - 1).fill(0);
        before.dungeon.mobs = [];
        before.dungeon.bolts = [];
        before.boss.fields.hp = 1;
        before.boss.fields.state = 'DOWN';
        before.boss.fields.downTimer = time.start(60_000);
        before.boss.action = null;
        const point = before.boss.poses.root.position;
        const start = [point[0], point[1] + 1, point[2] + 0.5];
        body.poses.root.position = [start[0], point[1], start[2]];
        before.arrows = [
            {
                shooterId: body.id,
                start,
                end: point.slice(),
                age: 0.15,
                flightTime: 0.18,
                arcHeight: 0.7,
                isScatter: false,
                shot: 0,
                damage: 100,
                chargeGroup: null,
                resonanceBoosted: null,
                pose: {
                    position: start.slice(),
                    rotation: [0, 0, 0],
                    scale: [1, 1, 1],
                    visible: true,
                },
            },
        ];
        const kill = () => {
            game.restore(structuredClone(before));
            game.step(1);
            return game.checkpoint();
        };
        const killed = kill();
        const replay = kill();
        const pickup = structuredClone(replay);
        const drop = pickup.loot.drops[0];
        const collector = pickup.units.find((unit) => unit.id === body.id);
        collector.poses.root.position = [drop.x + 0.4, 0, drop.z];
        Object.assign(collector.fields, { emergence: 0, emergenceKind: null, airborne: false });
        game.restore(pickup);
        const reveal = time.ceilTicks(250);
        game.step(reveal - 1);
        const waiting = game.checkpoint();
        game.step(1);
        const claimed = game.checkpoint();
        game.step(80);
        const screen = document.getElementById('raid-result');
        return {
            tick: killed.simTick,
            limit,
            reveal,
            hp: killed.boss.fields.hp,
            activeOnKill: killed.raid.status,
            drops: killed.loot.drops,
            replay: replay.loot.drops,
            beforePickup: waiting.loot.claims,
            claims: claimed.loot.claims,
            left: claimed.loot.drops.length,
            winner: body.id,
            outcome: claimed.raid.status,
            reason: claimed.raid.reason,
            shown: !screen.hidden,
            displayed: screen.dataset.outcome,
        };
    });
    assert.equal(result.tick, result.limit);
    assert.equal(result.hp, 0);
    assert.equal(result.activeOnKill, 'playing');
    assert.equal(result.drops.length, 1);
    assert.equal(result.drops[0].appearAt, result.limit + result.reveal);
    assert.deepEqual(result.replay, result.drops);
    assert.deepEqual(result.beforePickup, []);
    assert.equal(result.claims.length, 1, JSON.stringify(result));
    assert.equal(result.claims[0].key, result.drops[0].key);
    assert.equal(result.claims[0].owner, result.winner);
    assert.equal(result.left, 0);
    assert.equal(result.outcome, 'cleared');
    assert.equal(result.reason, null);
    assert.equal(result.shown, true);
    assert.equal(result.displayed, 'cleared');
    await page.waitForFunction(
        () =>
            !document.getElementById('retry-raid').disabled &&
            document.getElementById('raid-reward-items').children.length > 0,
    );
    assert.deepEqual(errors, []);
    console.log(JSON.stringify(result));
} finally {
    await browser?.close();
    await relay.close();
}

// SOULMORI_CHROME=1 node scripts/smoke-ranged.mjs [tier ...]
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { startLocalRelay } from '../server/local.js';
import { BossRoster } from '../src/raid/boss-roster.js';

const tiers = process.argv.length > 2 ? process.argv.slice(2).map(Number) : [1, 2, 3, 4, 5, 6];
const output = join(tmpdir(), 'soulmori-ranged');
await mkdir(output, { recursive: true });
const relay = await startLocalRelay({ port: 0 });
relay.setAvailable(false);

async function seekVolley({ tier, party }) {
    const { time, RaidCombatRules } = await import('/src/raid/simulation/rules.js');
    const { CastVariation } = await import('/src/raid/simulation/pattern-variants.js');
    const { BossRoster } = await import('/src/raid/boss-roster.js');
    const { VolleyPattern } = await import('/src/raid/simulation/volley.js');
    const { RaidCheckpointCodec } = await import('/src/raid/checkpoint.js');
    const { DungeonTier, RaidLoadout } = await import('/src/progression/model.js');
    const { Vector3 } = await import('three');
    const game = window.__soulmoriCapture;
    const codec = new RaidCheckpointCodec(game.checkpoint);
    const rules = RaidCombatRules.createCombatRules(tier);
    const { form } = BossRoster.forTier(tier);
    const definition = rules.bossPatterns.BOLT;
    const body = (state) => state.units.find((u) => u.isPlayer);
    if (party) game.join('peer', undefined, 8, 8);
    const initial = game.checkpoint();
    // Survive earlier moves without changing the boss's AI, cooldowns or attack cursor.
    for (const player of initial.units) player.fields.impactProtection = time.start(20000);
    if (tier === 1) body(initial).poses.root.position = [0, 0, 16];
    game.restore(initial);
    const order = [];
    let state = initial,
        targets;
    while (state.simTick < time.ceilTicks(20000) && state.castSequence <= 4) {
        const prior = state.boss.action;
        if (!prior)
            targets = state.units.filter((u) => u.isPlayer).map((u) => u.poses.root.position);
        game.step(prior && prior.phase !== 'RECOVER' ? 3 : 1);
        state = game.checkpoint();
        const action = state.boss.action;
        if (!action) continue;
        order[action.id - 1] = action.kind;
        if (action.kind === 'BOLT' && action.phase === 'WINDUP') break;
    }
    const cast = state.boss.action;
    if (cast?.kind !== 'BOLT' || cast.phase !== 'WINDUP' || cast.id > 4)
        throw Error('No ranged cast in first four attacks: ' + order.join(','));
    body(state).fields.impactProtection = 0;
    game.restore(state);
    const pattern = CastVariation.resolvePattern(definition, cast.roll);
    const vector = (v) => new Vector3().fromArray(v);
    const volley = (action) =>
        VolleyPattern.createVolley(
            form,
            {
                ...action,
                pattern,
                origin: vector(action.origin),
                point: vector(action.point),
                secondaryPoint: action.secondaryPoint ? vector(action.secondaryPoint) : null,
            },
            rules.arenaEdge,
        ).map((s) => ({
            start: s.start.toArray(),
            point: s.point.toArray(),
            radius: s.radius,
            launch: s.launch,
            impact: s.impact,
        }));
    const profile = state.players[0].participant.profile;
    const damage = RaidLoadout.mitigatedDamage(
        Math.round(pattern.damage * DungeonTier.tierInfo(tier).scale),
        profile.armor,
        profile.reduction,
    );
    window.rangedTest = { game, codec, pattern, body, volley, time };
    return {
        order,
        damage,
        name: pattern.name,
        point: cast.point,
        secondary: cast.secondaryPoint ?? null,
        targets,
        shots: volley(cast),
        position: game.snapshot().position,
    };
}

function advanceToFlight() {
    const test = window.rangedTest;
    const { game, codec, time, pattern, volley } = test;
    const moved = game.step(3, [255, 128, 0]);
    let action = game.checkpoint().boss.action;
    if (action.phase !== 'WINDUP') throw Error('Movement did not precede launch');
    const ticks = Math.ceil(time.remainingMs(action.clock) / time.stepMs - 1e-8);
    game.step(ticks + Math.floor(time.ceilTicks(pattern.activeMs) * 0.4));
    action = game.checkpoint().boss.action;
    test.flight = codec.save().slice();
    return {
        position: moved.position,
        phase: action.phase,
        shots: volley(action),
        point: action.point,
    };
}

function replayFlight() {
    const { game, codec, flight, volley, body, pattern, time } = window.rangedTest;
    const finish = () => {
        const state = game.checkpoint();
        const shots = volley(state.boss.action);
        const remaining = Math.ceil(time.remainingMs(state.boss.action.clock) / time.stepMs - 1e-8);
        const snapshot = game.step(remaining);
        const { boss } = game.checkpoint();
        return { shots, snapshot, action: boss.action };
    };
    const first = finish();
    game.restore(codec.load(flight));
    const replay = finish();

    // Stand in each successive blast, deliberately removing knockback and hit protection.
    // Only the cast's hit set should stop a second application, even across restores.
    const probe = codec.load(flight);
    const hp = 2000;
    body(probe).fields.hp = body(probe).fields.maxHp = hp;
    game.restore(probe);
    let remainingHp = hp;
    const samples = [];
    const impacts = [...first.shots].sort((a, b) => a.impact - b.impact);
    for (let i = 0; i < time.ceilTicks(pattern.activeMs); i++) {
        const state = game.checkpoint();
        const action = state.boss.action;
        if (action.phase !== 'ACTIVE') break;
        const fraction =
            time.elapsedMs(time.advance(action.clock), pattern.activeMs) / pattern.activeMs;
        const next = impacts[0];
        if (next && next.impact <= fraction) {
            const player = body(state);
            player.poses.root.position = [next.point[0], 0, next.point[2]];
            Object.assign(player.fields, {
                hp: remainingHp,
                maxHp: hp,
                airborne: false,
                impactProtection: 0,
                airVel: 0,
                landing: 0,
            });
            player.vectors.vel = [0, 0, 0];
            game.restore(state);
            while (impacts.length && impacts[0].impact <= fraction) impacts.shift();
        }
        const snapshot = game.step(1);
        if (snapshot.playerHp !== remainingHp) samples.push(remainingHp - snapshot.playerHp);
        remainingHp = snapshot.playerHp;
    }
    const end = game.checkpoint();
    return {
        first,
        replay,
        samples,
        remaining: impacts.length,
        hitIds: end.boss.action.hitIds,
        bodyId: body(end).id,
    };
}

async function checkTier(page, tier, party = false) {
    const query = new URLSearchParams({
        scene: 'R4',
        tier,
        debug: 1,
        manual: 1,
        relay: relay.url + '/health',
    });
    await page.goto(relay.url + '/?' + query);
    await page.waitForFunction(
        () => window.__soulmoriCapture || document.querySelector('.load-back'),
    );
    const start = await page.evaluate(seekVolley, { tier, party });
    const boss = BossRoster.forTier(tier);
    assert.equal(await page.locator('.boss-header strong').innerText(), boss.name);
    assert.equal(await page.locator('#raid-stage').innerText(), tier + '단계');
    assert.ok(await page.locator('#boss-call').isVisible());
    assert.ok((await page.locator('#boss-call').innerText()).includes(start.name), start.name);
    if (tier === 2 || tier === 5) assert.deepEqual(start.order, ['LEAP', 'BOLT']);
    assert.ok(
        start.shots.some((s) => s.point[0] === start.point[0] && s.point[2] === start.point[2]),
    );
    assert.equal(start.shots.length, [1, 2, 3, 3, 2, 5][tier - 1]);
    if (tier === 5) {
        if (party) {
            assert.deepEqual(start.shots[1].point, start.secondary);
            assert.deepEqual(
                [start.point, start.secondary].sort((a, b) => a[0] - b[0]),
                start.targets.sort((a, b) => a[0] - b[0]),
            );
        } else assert.equal(start.secondary, null);
    }
    const prefix = join(output, 'tier-' + tier + (party ? '-duo' : ''));
    await page.screenshot({ path: prefix + '-windup.png' });
    const active = await page.evaluate(advanceToFlight);
    assert.notDeepEqual(active.position, start.position);
    assert.equal(active.phase, 'ACTIVE');
    assert.deepEqual(active.point, start.point);
    assert.deepEqual(active.shots, start.shots);
    await page.screenshot({ path: prefix + '-active.png' });
    const result = await page.evaluate(replayFlight);
    assert.equal(result.first.action.phase, 'RECOVER');
    assert.deepEqual(result.first.shots, start.shots);
    assert.equal(result.first.action.kind, 'BOLT');
    assert.deepEqual(result.first, result.replay);
    assert.equal(result.remaining, 0);
    assert.deepEqual(result.samples, [start.damage]);
    assert.deepEqual(result.hitIds, [result.bodyId]);
    console.log(
        tier,
        boss.name,
        party ? 'duo' : 'solo',
        start.order.join(' → '),
        start.name,
        start.shots.length,
        'shots, one hit',
        result.samples[0],
    );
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
    page.on('console', (message) => {
        if (message.type() === 'error') errors.push(message.location().url + ' ' + message.text());
    });
    await page.route(relay.url + '/pwa/icon-192.png', (route) =>
        route.fulfill({ path: join(import.meta.dirname, '../pwa/icon-192.png') }),
    );
    for (const tier of tiers) {
        await checkTier(page, tier);
        if (tier === 5) await checkTier(page, tier, true);
        assert.deepEqual(errors, []);
    }
    console.log(output);
} finally {
    await browser?.close();
    await relay.close();
}

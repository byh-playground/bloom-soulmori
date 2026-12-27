// SOULMORI_CHROME=1 node scripts/smoke-pressure.mjs [--baseline] [--starter] [--orbit] [--dodge] [tier...]
// R4 rehearsal, no saved game. The baseline serves the v0.5.1 gameplay modules from Git.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { startLocalRelay } from '../server/local.js';

const args = process.argv.slice(2);
const baseline = args.includes('--baseline');
const orbit = args.includes('--orbit');
const starter = args.includes('--starter');
const tiers = args.filter((arg) => !arg.startsWith('--')).map(Number);
const ref = '4dadd04f160d0c5f3513f648687b036532f1fd60';
const root = join(import.meta.dirname, '..');
const relay = await startLocalRelay({ port: 0 });
relay.setAvailable(false);

async function measure({ tier, starter, orbit }) {
    const game = window.__soulmoriCapture;
    const { DungeonTier } = await import('/src/progression/model.js');
    const { RUNTIME, DUNGEON } = await import('/src/raid/simulation/rules.js');
    const tps = RUNTIME.tickRate;
    const start = game.checkpoint();
    const [x, , z] = start.boss.poses.root.position;
    const profile = start.players[0].participant.profile;
    if (!starter) {
        const scale = DungeonTier.tierInfo(tier).scale;
        profile.hp = Math.round(profile.hp * scale);
        profile.power = Math.round(profile.power * scale);
    }
    // The diagonal positions keep all four archers inside the arena even for offset twins.
    const d = 10 / Math.sqrt(2);
    const body = start.units.find((u) => u.isPlayer);
    body.fields.hp = body.fields.maxHp = profile.hp;
    body.poses.root.position = [x + d, 0, z + d];
    const results = [];
    for (const mode of orbit ? ['idle', 'orbit', 'party'] : ['idle', 'party']) {
        const count = mode === 'party' ? 4 : 1;
        game.restore(structuredClone(start));
        if (count === 4) {
            game.join('west', profile, x - d, z + d);
            game.join('north', profile, x - d, z - d);
            game.join('east', profile, x + d, z - d);
        }
        let hits = 0;
        const damageById = new Map();
        let firstDeath = null;
        let state = game.checkpoint();
        const limit = 20 * tps;
        // Sample inside the revive window; deathTick is the exact tick of the first defeat.
        while (state.simTick < limit && state.raid.status === 'playing') {
            let input = [128, 128, 0];
            const walking = mode === 'orbit';
            if (walking) {
                // Full-speed tangent with a radial correction toward 10 units; no hazard reads or dash.
                const [bx, , bz] = state.boss.poses.root.position;
                const [px, , pz] = state.units.find((u) => u.isPlayer).poses.root.position;
                const dx = px - bx,
                    dz = pz - bz;
                const radius = Math.hypot(dx, dz);
                const turn = Math.atan((radius - 10) / 4);
                const heading = Math.atan2(dz, dx) + Math.PI / 2 + turn;
                // Screen axes are rotated 45 degrees relative to the world X/Z plane.
                const angle = heading + Math.PI / 4;
                input = [
                    128 + Math.round(Math.cos(angle) * 127),
                    128 + Math.round(Math.sin(angle) * 127),
                    0,
                ];
            }
            game.step(Math.min(Math.floor(tps / (walking ? 5 : 2)), limit - state.simTick), input);
            state = game.checkpoint();
            // No healing on starter profiles. A lethal hit consumes the rest of a bar.
            // Both impact protection and revive time exceed the 500ms sample interval.
            for (const { unitId, participant } of state.players) {
                const { hp, maxHp } = state.units.find((u) => u.id === unitId).fields;
                const total = participant.deaths * maxHp + (hp > 0 ? maxHp - hp : 0);
                if (total > (damageById.get(unitId) ?? 0)) hits++;
                damageById.set(unitId, total);
            }
            if (firstDeath === null) {
                const ticks = state.units
                    .filter((u) => u.isPlayer && u.fields.deathTick >= 0)
                    .map((u) => u.fields.deathTick);
                if (ticks.length) firstDeath = Math.min(...ticks);
            }
        }
        const deaths = state.players.map((p) => p.participant.deaths);
        const damage = [...damageById.values()].reduce((a, b) => a + b, 0);
        results.push({
            mode,
            hits,
            tier,
            count,
            seconds: +(state.simTick / tps).toFixed(2),
            status: state.raid.status,
            firstDeath: firstDeath === null ? null : +(firstDeath / tps).toFixed(2),
            casts: state.castSequence,
            bodyDamage: damage,
            barsPerBody: +(damage / profile.hp / count).toFixed(2),
            expectedSouls: state.players.reduce((n, { participant }) => {
                // The original v0.5.1 baseline spawned a sixth soul on defeat.
                if (!DUNGEON.rescueMs) return n + participant.deaths;
                if (participant.phase === 'eliminated') return n;
                return n + DUNGEON.maxRevives - participant.revives;
            }, 0),
            deaths: deaths.reduce((a, b) => a + b, 0),
            victims: deaths.filter(Boolean).length,
            souls: state.units.filter((u) => u.isUserSoul).length,
            bossHpPct: +((100 * state.boss.fields.hp) / start.boss.fields.hp).toFixed(1),
        });
    }
    return results;
}

// Replay the same warning with a single dash, followed by walking in that
// direction. Count clean escapes through the entire active window, not just
// the first tick of immunity. This is an input grid, not a player probability.
async function dodgeGrid(tier) {
    const game = window.__soulmoriCapture;
    const { time, RaidCombatRules } = await import('/src/raid/simulation/rules.js');
    const { createRaidCheckpointCodec } = await import('/src/raid/checkpoint.js');
    const codec = createRaidCheckpointCodec(game.checkpoint);
    let state = game.checkpoint();
    for (let i = 0; i < 90 && !state.boss.action; i++) {
        game.step(1);
        state = game.checkpoint();
    }
    const save = codec.save();
    const { kind, clock } = state.boss.action;
    const rules = RaidCombatRules.createCombatRules(tier);
    const base = rules.bossPatterns[kind];
    const pattern =
        typeof base.radius === 'number'
            ? base
            : (
                  await import('/src/raid/simulation/pattern-variants.js')
              ).CastVariation.resolvePattern(base, state.boss.action.roll);
    const ticks = time.ceilTicks(time.remainingMs(clock)) + time.ceilTicks(pattern.activeMs);
    const clean = () => {
        const after = game.checkpoint();
        const body = after.units.find((u) => u.isPlayer);
        return after.players[0].participant.deaths === 0 && body.fields.hp === body.fields.maxHp;
    };
    game.step(ticks);
    if (clean()) throw Error('Opener did not threaten the starting position');
    const results = [];
    for (let delay = 100; delay <= 1200; delay += 100) {
        let avoided = 0;
        for (const [x, y] of [
            [255, 128],
            [1, 128],
            [128, 255],
            [128, 1],
        ]) {
            const wait = time.ceilTicks(delay);
            if (wait >= ticks) continue;
            game.restore(codec.load(save));
            game.step(wait);
            game.step(1, [x, y, 1]);
            game.step(ticks - wait - 1, [x, y, 0]);
            if (clean()) avoided++;
        }
        results.push(avoided);
    }
    return { tier, kind, avoided: results.reduce((a, b) => a + b, 0), trials: 48, results };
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
    const page = await browser.newPage({ viewport: { width: 390, height: 640 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.stack || e.message));
    page.on('console', (msg) => {
        if (msg.type() === 'error') errors.push(msg.location().url + ' ' + msg.text());
    });
    await page.route(relay.url + '/pwa/icon-192.png', (route) =>
        route.fulfill({ path: join(root, 'pwa/icon-192.png') }),
    );
    if (baseline) {
        const modules = new Map();
        await page.route(relay.url + '/src/**/*.js', async (route) => {
            const path = new URL(route.request().url()).pathname.slice(1);
            if (path.startsWith('src/vendor/')) return route.continue();
            if (!modules.has(path))
                modules.set(path, execFileSync('git', ['show', ref + ':' + path], { cwd: root }));
            await route.fulfill({ contentType: 'text/javascript', body: modules.get(path) });
        });
    }
    console.log(
        baseline ? 'v0.5.1' : 'working tree',
        args.includes('--dodge')
            ? 'first warning, 4 directions x 12 timings'
            : starter
              ? 'starter'
              : 'tier-scaled HP and attack',
    );
    for (const tier of tiers.length ? tiers : [1, 2, 3, 4, 5, 6]) {
        assert.ok(Number.isInteger(tier) && tier >= 1 && tier <= 6);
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
        assert.equal(await page.locator('#raid-stage').textContent(), tier + '단계');
        if (args.includes('--dodge')) {
            console.log(JSON.stringify(await page.evaluate(dodgeGrid, tier)));
            assert.deepEqual(errors, []);
            continue;
        }
        const rows = await page.evaluate(measure, { tier, starter, orbit });
        for (const row of rows) {
            assert.ok(row.seconds === 20 || row.status !== 'playing');
            assert.ok(row.casts > 0);
            assert.equal(row.expectedSouls, row.souls);
            console.log(JSON.stringify(row));
        }
        assert.deepEqual(errors, []);
    }
} finally {
    await browser?.close();
    await relay.close();
}

import test from 'node:test';
import assert from 'node:assert/strict';
import { SLOT, validateRaidLoadout } from '../src/progression/model.js';
import { ROOM_EDGE, SIDES } from '../src/dungeon/simulation/route.js';
import { DT } from '../src/raid/simulation/rules.js';
import { createRaidHeadlessWorld } from '../src/raid/raid-headless-world.js';
import { createConfirmedRaidSettlement, readRaidResultFacts } from '../src/raid/settlement.js';

function combatProjection(replay) {
    const loadout = Object.fromEntries(Object.keys(SLOT).map((slot) => [slot, null]));
    const effects = [];
    const world = createRaidHeadlessWorld(
        {
            launchSeed: 91,
            dungeonTier: 1,
            launchProfile: validateRaidLoadout(loadout, 'feather'),
        },
        { onFx: (kind, data) => effects.push({ kind, data }) },
    );
    world.bindConnection({ connection: { confirmedBacklog: 0 } });
    const playerId = 'projection-test';
    world.welcome(playerId);
    world.prime({ seed: 91, tick: 0 });
    const membership = [{ type: 'join', playerId, meta: { loadout, look: 'feather' } }];
    world.tick([], { tick: 0, membership, resimulating: replay });
    const body = world.readLocal();
    const mob = world.dungeon.dungeon.nearest(body.root.position);
    body.root.position.copy(mob.root.position).add({ x: 1.8, y: 0, z: 0 }).setY(0);
    body.attackIntervalMs = 3200;
    body.hp = 42;
    for (let tick = 1; tick < 180; tick++) {
        world.tick([], { tick, membership: [], resimulating: replay });
    }
    return { effects, world };
}

test('real raid hits and death produce stable view events, not checkpoint transfers or replay duplicates', () => {
    const { world, effects } = combatProjection(false);
    const replay = combatProjection(true);
    assert.deepEqual(replay.world.checkpoint(), world.checkpoint());
    assert.deepEqual(replay.effects, []);
    const flash = effects.find(({ kind, data }) => kind === 'flash' && data[0] === 'archer');
    assert.equal(flash?.data[1], world.readLocal().id);
    assert.ok(['body', 'head'].includes(flash?.data[2]));
    const fall = effects.find(({ kind }) => kind === 'fall');
    assert.equal(fall?.data[0], world.readLocal().id);
    assert.equal(fall?.data[1].length, 3);
});

test('the projected result retains actual confirmed loot and displays once after the exclusive seal', () => {
    const { world } = combatProjection(false);
    const results = [];
    const settlement = createConfirmedRaidSettlement((result) => results.push(result));
    const loot = { receipts: [{ key: 'seed-fixture' }], firstRoom: true };
    const raid = { status: 'failed', reason: 'timeout', finishedAt: 180 };
    const capture = () =>
        readRaidResultFacts({
            raid,
            units: world.units,
            player: world.readLocal(),
            boss: world.encounter.boss,
            loot,
            depth: world.dungeon.dungeon.depth,
        });
    assert.equal(settlement.observe(raid, 180, capture), false);
    assert.equal(settlement.observe(raid, 181, capture), true);
    assert.equal(settlement.observe(raid, 182, capture), false);
    assert.equal(results[0].reason, 'timeout');
    assert.deepEqual(results[0].loot, loot);
    assert.equal(results.length, 1);
});

test('a real hit on the giant boss produces its embedded arrow visual', () => {
    const loadout = Object.fromEntries(Object.keys(SLOT).map((slot) => [slot, null]));
    const effects = [];
    const world = createRaidHeadlessWorld(
        {
            launchSeed: 91,
            dungeonTier: 6,
            launchProfile: validateRaidLoadout(loadout, 'feather'),
        },
        { onFx: (kind, data) => effects.push({ kind, data }) },
    );
    world.bindConnection({ connection: { confirmedBacklog: 0 } });
    const playerId = 'boss-projection-test';
    world.welcome(playerId);
    world.prime({ seed: 91, tick: 0 });
    const membership = [{ type: 'join', playerId, meta: { loadout, look: 'feather' } }];
    world.tick([], { tick: 0, membership, resimulating: false });
    const body = world.readLocal();
    const room = world.dungeon.dungeon;
    for (let tick = 1; room.active && tick <= 5; tick++) {
        for (let i = 0; room.remaining && i < 200; i++) {
            for (let m; (m = room.nearest(body.root.position));) room.damage(m, 100000);
            room.advance(
                DT,
                [],
                () => {},
                () => {},
            );
        }
        const [x, z] = SIDES[(room.entry + 1) % SIDES.length];
        body.root.position.set((ROOM_EDGE - 0.4) * x, 0, (ROOM_EDGE - 0.4) * z);
        world.tick([], { tick, membership: [], resimulating: false });
    }
    assert.equal(room.active, false);
    body.root.position.copy(world.encounter.boss.root.position).add({ x: 0, y: 0, z: 5 });
    for (let tick = 6; tick < 100; tick++)
        world.tick([], { tick, membership: [], resimulating: false });
    const stuck = effects.find(({ kind }) => kind === 'stuck-arrow');
    assert.equal(stuck?.data[0].length, 3);
    assert.equal(stuck?.data[1].length, 3);
    assert.ok(effects.some(({ kind, data }) => kind === 'flash' && data[0] === 'boss'));
});

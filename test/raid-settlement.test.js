import assert from 'node:assert/strict';
import test from 'node:test';
import { MultiplayerController } from '../src/vendor/gamekit/multiplayer.js';
import { RAID_NETWORK_SETTINGS } from '../src/raid/network-settings.js';
import { createConfirmedRaidSettlement, readRaidResultFacts } from '../src/raid/settlement.js';

test('a predicted clear cannot close the raid or write loot; the confirmed clear commits once', () => {
    let now = 0;
    const controller = new MultiplayerController({
        ...RAID_NETWORK_SETTINGS,
        rollback: { windowTicks: 3, reservationLeadTicks: 0 },
        now: () => now,
    });
    const group = { id: 'raid', epoch: 0, hostId: 'relay', hostKind: 'server', players: ['a'] };
    const host = controller.createHost({ group });
    let raid = { status: 'playing', finishedAt: null };
    const effects = [];
    const terminal = createConfirmedRaidSettlement((result) =>
        effects.push(['finish socket', 'persist', 'result screen', result]),
    );
    const encoder = new TextEncoder();
    const decoder = new TextDecoder();
    const world = controller.createRollbackReplica({
        group,
        localPlayerId: 'a',
        adapter: {
            save: () => encoder.encode(JSON.stringify(raid)),
            load(bytes) {
                raid = JSON.parse(decoder.decode(bytes));
            },
            step({ tick, commands }) {
                if (raid.status === 'playing' && commands.length) {
                    raid = { status: 'cleared', finishedAt: tick };
                }
            },
        },
    });
    function frame() {
        controller.advanceFrame({ now, replica: world });
        terminal.observe(raid, world.confirmedBoundary, () => ({
            outcome: raid.status,
            damage: 100,
            souls: 2,
        }));
    }
    assert(world.submitLocal(1, Uint8Array.of(128, 128, 1), () => true));
    frame();
    assert.equal(raid.status, 'cleared');
    assert.deepEqual(effects, []);
    world.replica.receive('relay', host.seal(1));
    now = 1;
    frame();
    assert.equal(raid.status, 'playing');
    assert.deepEqual(effects, []);

    assert(world.submitLocal(2, Uint8Array.of(128, 128, 1), () => true));
    assert.equal(host.reserve('a', 2, Uint8Array.of(128, 128, 1), 1), 'accepted');
    now = 50;
    frame();
    assert.equal(raid.status, 'cleared');
    assert.deepEqual(effects, []);
    world.replica.receive('relay', host.seal(2));
    now = 51;
    frame();
    now = 52;
    frame();
    assert.deepEqual(effects, [
        [
            'finish socket',
            'persist',
            'result screen',
            { outcome: 'cleared', damage: 100, souls: 2 },
        ],
    ]);
    assert(Object.isFrozen(terminal.result));
});

test('worker sends only end-screen facts and confirmed loot, and duplicate receipts cannot settle twice', () => {
    const confirmedLoot = { receipts: [{ key: 'reward:1' }], firstRoom: true };
    const facts = readRaidResultFacts({
        units: [
            { isUserSoul: true, ownerId: 4, hp: 3 },
            { isUserSoul: true, ownerId: 4, hp: 0 },
            { isUserSoul: true, ownerId: 6, hp: 3 },
        ],
        player: {
            id: 4,
            participant: { damage: 240, phase: 'eliminated', revivesRemaining: 0, private: 9 },
        },
        raid: { status: 'failed', reason: 'timeout' },
        boss: { hp: 10, maxHp: 20 },
        loot: confirmedLoot,
        depth: 3,
    });
    assert.deepEqual(facts, {
        outcome: 'failed',
        reason: 'timeout',
        personalDamage: 240,
        damage: 50,
        souls: 2,
        activeSouls: 1,
        revives: 0,
        loot: confirmedLoot,
        depth: 3,
        phase: 'eliminated',
    });
    const committed = [];
    const settlement = createConfirmedRaidSettlement((facts) => committed.push(facts));
    assert.equal(settlement.acceptConfirmed({ ...facts, outcome: 'playing' }), false);
    assert.equal(settlement.acceptConfirmed(structuredClone(facts)), true);
    assert.equal(settlement.acceptConfirmed(facts), false);
    assert.deepEqual(committed, [facts]);
});

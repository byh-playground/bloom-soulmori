import assert from 'node:assert/strict';
import test from 'node:test';
import { MultiplayerController } from '../src/vendor/gamekit/multiplayer.js';
import { RAID_NETWORK_SETTINGS } from '../src/raid/network-settings.js';
import { createConfirmedRaidSettlement } from '../src/raid/settlement.js';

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

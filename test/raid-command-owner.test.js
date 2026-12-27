import test from 'node:test';
import assert from 'node:assert/strict';
import { RaidCommandRunner, LocalRaidDriver } from '../src/raid/raid-combat-actions.js';

test('local driver consumes one edge and runs commands, motion, journal and sealed loot in the original order', () => {
    const trace = [];
    const clock = { simTick: 0 };
    const neutralInput = Uint8Array.of(128, 128, 0);
    const owner = new RaidCommandRunner({
        record: (commands) =>
            trace.push(['record', commands.map((c) => [c.playerId, ...c.payload])]),
        simulateRaidTick: (commands) => {
            clock.simTick++;
            trace.push(['simulation', commands.map((c) => [c.playerId, ...c.payload])]);
        },
        recordMotion: () => trace.push(['motion', clock.simTick]),
        neutralInput,
        readLocalId: () => 'local',
        online: false,
        stageLoot: (tick) => trace.push(['stage-loot', tick]),
        publishLoot: (tick) => trace.push(['publish-loot', tick]),
        clock,
    });
    let pending = 1;
    const driver = new LocalRaidDriver({
        resetInputs: () => trace.push(['reset']),
        neutralInput,
        takeEdge: (packet) => {
            const edge = packet[2] && pending;
            pending = 0;
            return edge;
        },
        advanceSimulation: owner.advanceSimulation.bind(owner),
    });
    assert.deepEqual(driver.advance(Uint8Array.of(255, 128, 1)), { status: 'advanced', tick: 1 });
    assert.deepEqual(driver.advance(Uint8Array.of(255, 128, 1)), { status: 'advanced', tick: 2 });
    assert.deepEqual(driver.advance(Uint8Array.of(0)), { status: 'advanced', tick: 3 });
    driver.releaseInput();
    assert.deepEqual(trace, [
        [
            'simulation',
            [
                ['local', 255, 128, 0],
                ['local', 128, 128, 1],
            ],
        ],
        ['motion', 1],
        [
            'record',
            [
                ['local', 255, 128, 0],
                ['local', 128, 128, 1],
            ],
        ],
        ['stage-loot', 1],
        ['publish-loot', 2],
        ['simulation', [['local', 255, 128, 0]]],
        ['motion', 2],
        ['record', [['local', 255, 128, 0]]],
        ['stage-loot', 2],
        ['publish-loot', 3],
        ['simulation', [['local', 128, 128, 0]]],
        ['motion', 3],
        ['record', [['local', 128, 128, 0]]],
        ['stage-loot', 3],
        ['publish-loot', 4],
        ['reset'],
    ]);
});

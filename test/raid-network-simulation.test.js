import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RaidNetworkSimulation } from '../src/raid/raid-network-simulation.js';

function simulate({ backlog = 0, throwOnTick = false, throwOnRestore = false } = {}) {
    const calls = [];
    const record =
        (name) =>
        (...args) =>
            calls.push([name, ...args]);
    const bridge = new RaidNetworkSimulation({
        restoreCheckpoint(snapshot, retire) {
            record('restore')(snapshot);
            if (throwOnRestore) throw new Error('fixture restore error');
            if (retire) retire('old soul');
        },
        restartWorld: record('restart'),
        releaseRetiredSouls: record('release'),
        lootHistory: {
            resetLootHistory: record('reset loot'),
            rewindLootHistory: record('rewind loot'),
            stageLoot: record('stage loot'),
        },
        applyMembership: record('membership'),
        advanceTick(commands) {
            record('tick')(commands);
            if (throwOnTick) throw new Error('fixture tick error');
        },
        readConfirmedBacklog: () => backlog,
        writeReplaying: record('replaying'),
        writeAuthorityTick: record('authority'),
    });
    const correction = {
        resetVisualCorrections: record('reset visual'),
        rememberRollbackPositions: record('remember visual'),
    };
    return { bridge, calls, correction, record };
}

test('multiplayer admission seeds a fresh world or restores a snapshot before staging loot', () => {
    const fresh = simulate();
    fresh.bridge.prime({ seed: 42, tick: 10 }, fresh.correction);
    assert.deepEqual(fresh.calls, [
        ['release'],
        ['reset visual'],
        ['restart', 42],
        ['reset loot'],
        ['stage loot', 9],
    ]);
    const resume = simulate();
    resume.bridge.prime({ snapshot: '{"simTick":22}', tick: 22 }, resume.correction);
    assert.deepEqual(resume.calls, [
        ['release'],
        ['reset visual'],
        ['restore', { simTick: 22 }],
        ['reset loot'],
        ['stage loot', 21],
    ]);
});

test('restore rewinds the overlap before replay and always clears the suppression flag', () => {
    const snapshot = { simTick: 12 };
    const success = simulate();
    success.bridge.restore(snapshot, success.correction, success.record('retire'));
    assert.deepEqual(success.calls, [
        ['rewind loot', 12],
        ['remember visual'],
        ['replaying', true],
        ['release'],
        ['restore', snapshot],
        ['retire', 'old soul'],
        ['stage loot', 11],
        ['replaying', false],
    ]);
    const failure = simulate({ throwOnRestore: true });
    assert.throws(
        () => failure.bridge.restore(snapshot, failure.correction),
        /fixture restore error/,
    );
    assert.deepEqual(failure.calls.at(-1), ['replaying', false]);
    assert.ok(!failure.calls.some(([name]) => name === 'stage loot'));
});

test('membership enters before commanded steps under the current authority tick', () => {
    for (const [backlog, resimulating, replaying] of [
        [6, false, false],
        [7, false, true],
        [0, true, true],
    ]) {
        const fixture = simulate({ backlog });
        const commands = ['roll'];
        fixture.bridge.tick(commands, { tick: 17, membership: ['join', 'leave'], resimulating });
        assert.deepEqual(fixture.calls, [
            ['replaying', replaying],
            ['authority', 17],
            ['membership', 'join'],
            ['membership', 'leave'],
            ['tick', commands],
            ['stage loot', 17],
            ['replaying', false],
            ['authority', null],
        ]);
    }
    const failure = simulate({ throwOnTick: true });
    assert.throws(
        () => failure.bridge.tick([], { tick: 18, membership: [], resimulating: false }),
        /fixture tick error/,
    );
    assert.deepEqual(failure.calls.slice(-2), [
        ['replaying', false],
        ['authority', null],
    ]);
    assert.ok(!failure.calls.some(([name]) => name === 'stage loot'));
});

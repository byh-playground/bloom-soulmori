import test from 'node:test';
import assert from 'node:assert/strict';
import { RaidHeadlessWorld } from '../src/raid/raid-headless-world.js';
import { RaidJournal } from '../src/raid/raid-journal.js';
import { RaidUsage } from '../src/raid/raid-usage.js';
import { ProgressionProfile, RaidLoadout } from '../src/progression/model.js';

test('solo recording closes exactly once with unmodified journal bytes and summary', async () => {
    const options = {
        mode: 'solo',
        launchSeed: 91,
        dungeonTier: 1,
        launchProfile: RaidLoadout.computeProfile(
            ProgressionProfile.getLoadout(ProgressionProfile.defaultProfile(1)),
        ),
        activeRun: { freshLoot: false },
    };
    const world = new RaidHeadlessWorld(options, { playback: true });
    const calls = [];
    const recorder = {
        matchId: 'solo-proof',
        async prepare(payload) {
            calls.push(['prepare', payload]);
        },
    };
    const usage = new RaidUsage({
        live: false,
        metrics: {
            beginMatch(meta) {
                calls.push(['begin', meta]);
                return recorder;
            },
            async recordMatch(current, summary) {
                assert.equal(current, recorder);
                calls.push(['record', summary]);
            },
            track(...args) {
                calls.push(['track', ...args]);
            },
        },
    });
    const record = usage.solo(options, world);
    const journal = new RaidJournal({
        ...options,
        seed: options.launchSeed,
        matchId: recorder.matchId,
        freshLoot: false,
    });
    let result;
    for (const commands of [[{ playerId: 'local', payload: Uint8Array.of(255, 128, 0) }], []]) {
        world.soloTick(commands);
        if (commands.length === 0)
            world.encounter.raid.finish(
                { online: false, onFinished() {}, onOfflineFinish() {} },
                'failed',
                'timeout',
            );
        const tick = world.clock.simTick - 1;
        journal.observe(tick, commands, [], world);
        result = journal.confirm(tick + 1);
        record(commands);
    }
    assert.equal(result.summary.outcome, 'failed');
    assert.equal(result.summary.ticks, 2);
    record([]);
    record([]);
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(calls, [
        ['begin', { mode: 'solo', seed: options.launchSeed }],
        ['prepare', result.payload],
        ['record', result.summary],
    ]);
});

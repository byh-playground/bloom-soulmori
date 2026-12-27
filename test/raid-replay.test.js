import test from 'node:test';
import assert from 'node:assert/strict';
import { VERSION } from '../src/version.js';
import { createRaidHeadlessWorld } from '../src/raid/raid-headless-world.js';
import { RaidJournal, MAX_TICKS } from '../src/raid/raid-journal.js';
import { createRaidUsage, raidMetricsEnabled } from '../src/raid/raid-usage.js';
import { RecordedRaid } from '../src/raid/raid-replay.js';
const replay = new RecordedRaid();
import { RaidLoadout, ProgressionProfile } from '../src/progression/model.js';

test('온라인 원정은 예측을 교체하고 완료 확정 뒤에만 익명 재생을 제공한다', () => {
    const loadout = ProgressionProfile.getLoadout(ProgressionProfile.defaultProfile(1));
    const init = {
        mode: 'online',
        matchId: 'raid-proof',
        launchSeed: 49220,
        seed: 1132,
        dungeonTier: 1,
        launchProfile: RaidLoadout.computeProfile(loadout),
    };
    const world = createRaidHeadlessWorld(init);
    const journal = new RaidJournal(init);
    const playerId = 'private-seat';
    world.bindConnection({ connection: { confirmedBacklog: 0 } });
    world.welcome(playerId);
    world.prime({ seed: init.seed, tick: 0 });
    const join = (id) => ({
        type: 'join',
        playerId: id,
        meta: { loadout, look: 'feather', guest: { nickname: 'private-name' } },
    });
    const changes = new Map([
        [0, [join(playerId)]],
        [12, [join('private-visitor')]],
        [72, [{ type: 'leave', playerId: 'private-visitor' }]],
    ]);
    let complete;
    for (let tick = 0; tick < MAX_TICKS; tick++) {
        const membership = changes.get(tick) ?? [];
        const commands = tick === 10 ? [{ playerId, payload: Uint8Array.of(128, 128, 1) }] : [];
        if (tick === 99) {
            const before = world.checkpoint();
            const prediction = [{ playerId, payload: Uint8Array.of(255, 128, 0) }];
            world.tick(prediction, { tick, membership, resimulating: false });
            journal.observe(tick, prediction, membership, world);
            journal.rewind(tick);
            world.restore(before);
        }
        world.tick(commands, { tick, membership, resimulating: tick === 99 });
        journal.observe(tick, commands, membership, world);
        assert.equal(journal.confirm(tick), null);
        complete = journal.confirm(tick + 1);
        if (complete) break;
    }
    assert.equal(complete.payload.truncated, false);
    assert.deepEqual(Array.from(complete.payload.inputs), [10, 0, 0, 128, 128, 1]);
    assert.deepEqual(
        complete.payload.memberships.map(([tick, events]) => [tick, events[0].slot]),
        [
            [0, 0],
            [12, 1],
            [72, 1],
        ],
    );
    assert.doesNotMatch(JSON.stringify(complete.payload), /private-/);
    const record = { mode: init.mode, build: VERSION, replay: complete.payload };
    const trace = replay.timeline(record);
    assert.deepEqual(
        trace.events.map((e) => e.label),
        ['P1 · 참가', 'P1 · 회피', 'P2 · 참가', 'P2 · 퇴장'],
    );
    const scene = replay.simulate(record);
    assert.equal(scene.frames.at(-1).status, world.encounter.raid.status);
    const tampered = structuredClone(record);
    tampered.replay.checks[0][1] ^= 1;
    assert.throws(() => replay.simulate(tampered), /hash/);
});

test('중간에 끊긴 원정과 시험·쇼케이스는 운영 경기를 만들지 않는다', () => {
    const loc = new URL('https://byh-playground.github.io/bloom-soulmori/');
    assert.equal(raidMetricsEnabled(loc, loc.searchParams), true);
    for (const key of ['debug', 'scene', 'preview', 'test', 'showcase', 'replay']) {
        assert.equal(raidMetricsEnabled(loc, new URLSearchParams(key + '=1')), false);
    }
    const events = [];
    const usage = createRaidUsage({
        metrics: { beginMatch: () => ({}), track: (category, target, event) => events.push(event) },
    });
    usage.receive({ type: 'record-start', meta: {} });
    usage.interrupt();
    usage.interrupt();
    usage.receive({ type: 'record-start', meta: {} });
    usage.receive({ type: 'record-complete', record: { truncated: true } });
    assert.deepEqual(events, ['interrupted', 'truncated']);
});

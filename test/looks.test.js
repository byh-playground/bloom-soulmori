import assert from 'node:assert/strict';
import test from 'node:test';
import { ArcherLooks } from '../src/progression/looks.js';
import { RaidLoadout, ProgressionProfile } from '../src/progression/model.js';
import { createProgressSave } from '../src/progression/storage.js';
import { createRaidCheckpointCodec } from '../src/raid/checkpoint.js';
import { RaidParticipant } from '../src/raid/simulation/participant.js';
import { memoryAdapter } from '../src/vendor/gamekit/save.js';

test('only registered look IDs cross the profile boundary', () => {
    assert.deepEqual(
        ArcherLooks.entries.map(({ id }) => id),
        ['feather', 'sprout', 'bunny'],
    );
    for (const { id } of ArcherLooks.entries) assert.equal(ArcherLooks.normalize(id), id);
    for (const value of [undefined, null, false, 0, ['sprout'], {}, 'constructor', 'BUNNY'])
        assert.equal(ArcherLooks.normalize(value), 'feather');
});

test('v1 saves and unfinished runs without cosmetic data remain playable', async () => {
    const legacy = ProgressionProfile.defaultProfile(42);
    new ProgressionProfile(legacy).beginRun(1);
    delete legacy.look;
    delete legacy.run.look;
    const adapter = memoryAdapter({ progress: { ...legacy, schema: 1, revision: 7 } });
    const save = createProgressSave(() => 0, adapter);
    const loaded = await save.load();
    assert.deepEqual(loaded, {
        ...legacy,
        look: 'feather',
        run: { ...legacy.run, look: 'feather' },
    });
    assert.equal(save.revision, 7);
    save.dispose();
});

test('a selected look persists independently of the raid ticket and equipment', async () => {
    const adapter = memoryAdapter();
    const save = createProgressSave(() => 42, adapter);
    await save.load();
    await save.update((p) => {
        p.look = 'sprout';
    });
    await save.update((p) => new ProgressionProfile(p).beginRun(1, 'online'));
    await save.update((p) => {
        p.look = 'bunny';
    });
    save.dispose();
    const reopened = createProgressSave(() => 0, adapter);
    const { look, run } = await reopened.load();
    assert.equal(look, 'bunny');
    assert.equal(run.look, 'sprout');
    const control = new ProgressionProfile(ProgressionProfile.defaultProfile(42)).beginRun(
        1,
        'online',
    );
    assert.deepEqual(run.loadout, control.loadout);
    assert.equal(run.seed, control.seed);
    assert.deepEqual(RaidLoadout.validateRaidLoadout(run.loadout, run.look), {
        ...RaidLoadout.computeProfile(control.loadout),
        look: 'sprout',
    });
    await reopened.update((p) => {
        p.look = { id: 'bunny' };
        p.run.look = 'obsolete';
    });
    assert.equal(reopened.data.look, 'feather');
    assert.equal(reopened.data.run.look, 'feather');
    reopened.dispose();
});

test('participant cosmetics survive checkpoint round trips without changing combat stats', () => {
    const loadout = ProgressionProfile.getLoadout(ProgressionProfile.defaultProfile(42));
    const profiles = ArcherLooks.entries.map(({ id }) =>
        RaidLoadout.validateRaidLoadout(loadout, id),
    );
    const players = profiles.map((p) => ({ participant: new RaidParticipant(p).snapshot() }));
    const codec = createRaidCheckpointCodec(() => ({ players }));
    const restored = codec.load(codec.save());
    for (const [i, { participant }] of restored.players.entries()) {
        assert.deepEqual(RaidParticipant.restore(participant).profile, profiles[i]);
        assert.deepEqual({ ...profiles[i], look: 'feather' }, profiles[0]);
    }
    const legacy = restored.players[2].participant;
    delete legacy.profile.look;
    assert.equal(RaidParticipant.restore(legacy).profile.look, 'feather');
    legacy.profile.look = '<invalid>';
    assert.equal(RaidParticipant.restore(legacy).profile.look, 'feather');
    assert.equal(RaidLoadout.validateRaidLoadout(loadout, ['sprout']).look, 'feather');
});

import assert from 'node:assert/strict';
import test from 'node:test';
import {
    beginProgressionRun,
    beginRun,
    getStageProgress,
    LOOT,
    defaultProfile,
    equipItem,
    inheritItem,
    inheritance,
    itemOf,
    settleRun,
    tierInfo,
    validateProfile,
} from '../src/progression/model.js';
import { SeededPRNG } from '../src/vendor/gamekit/deterministic.js';

test('seed 42 preserves the original tier-1 settlement', () => {
    const profile = defaultProfile(42);
    const run = beginRun(profile, 1);
    assert.equal(run.seed, 2581720956);
    const result = settleRun(profile, run.id, 'cleared');
    assert.deepEqual(result.items, ['i7', 'i8', 'i9']);
    const [bow, ring, otherBow] = result.items.map((id) => itemOf(profile, id));
    assert.deepEqual([bow.defId, bow.stats.power.current], ['windBow', 27]);
    assert.deepEqual(
        [ring.defId, ring.stats.crit.current, ring.stats.haste.current],
        ['skyRing', 0.041, 9.8],
    );
    assert.deepEqual([otherBow.defId, otherBow.stats.power.current], ['windBow', 29]);
    assert.equal(settleRun(profile, run.id, 'cleared'), null);
    assert.equal(profile.clears[0], 1);
    assert.doesNotThrow(() => validateProfile(profile));
});

test('failure and abandonment grant nothing; a pending run locks equipment', () => {
    for (const outcome of ['failed', 'abandoned']) {
        const profile = defaultProfile(42);
        const run = beginRun(profile, 1);
        assert.throws(() => equipItem(profile, profile.equipped.weapon));
        assert.deepEqual(settleRun(profile, run.id, outcome).items, []);
        assert.equal(profile.items.length, 6);
        assert.equal(profile.run, null);
    }
    assert.equal(tierInfo(6).hp, 121500);
});

test('inheritance consumes only the donor and preserves the target original', () => {
    const profile = defaultProfile(42);
    const run = beginRun(profile, 1);
    const result = settleRun(profile, run.id, 'cleared');
    const [main, , donor] = result.items;
    const target = itemOf(profile, main);
    const origin = target.stats.power.original;
    const cap = inheritance(target, itemOf(profile, donor)).find((x) => x.id === 'power');
    assert.ok(cap.to > cap.from);
    inheritItem(profile, main, donor, new SeededPRNG(42));
    assert.equal(itemOf(profile, donor), undefined);
    assert.equal(itemOf(profile, main).stats.power.original, origin);
    assert.ok(itemOf(profile, main).stats.power.current >= origin);
});

test('stage progression advances only after a personal clear; reruns do not move the next boss', () => {
    const profile = defaultProfile(42);
    assert.deepEqual(getStageProgress(profile), { nextTier: 1, completed: false });
    assert.throws(() => beginProgressionRun(profile, 2, 'online'), /먼저 정복/);
    assert.equal(profile.nextRun, 1);
    for (const outcome of ['failed', 'abandoned', 'cleared']) {
        const run = beginProgressionRun(profile, undefined, 'online');
        assert.equal(run.tier, 1);
        assert.equal(run.mode, 'online');
        settleRun(profile, run.id, outcome);
    }
    assert.equal(getStageProgress(profile).nextTier, 2);
    const replay = beginProgressionRun(profile, 1, 'local');
    assert.equal(replay.tier, 1);
    settleRun(profile, replay.id, 'cleared');
    assert.equal(getStageProgress(profile).nextTier, 2);
    const second = beginProgressionRun(profile);
    assert.equal(second.tier, 2);
    settleRun(profile, second.id, 'cleared');
    assert.equal(getStageProgress(profile).nextTier, 3);
});

test('legacy out-of-order clears remain and the final stage remains replayable', () => {
    const profile = defaultProfile(42);
    const legacy = beginRun(profile, 2);
    settleRun(profile, legacy.id, 'cleared');
    assert.equal(getStageProgress(profile).nextTier, 1);
    const first = beginProgressionRun(profile);
    settleRun(profile, first.id, 'cleared');
    assert.equal(getStageProgress(profile).nextTier, 3);
    for (let tier = 3; tier <= LOOT.tiers; tier++) {
        const run = beginProgressionRun(profile);
        assert.equal(run.tier, tier);
        settleRun(profile, run.id, 'cleared');
    }
    assert.deepEqual(getStageProgress(profile), { nextTier: LOOT.tiers, completed: true });
    assert.equal(beginProgressionRun(profile).tier, LOOT.tiers);
});

test('an unresumable online attempt can be replaced without losing progress or paying old rewards', () => {
    const profile = defaultProfile(42);
    settleRun(profile, beginRun(profile, 1).id, 'cleared');
    const old = beginProgressionRun(profile, 2, 'online');
    const { items, equipped, clears, lastResult } = structuredClone(profile);
    assert.throws(() => beginProgressionRun(profile, 2, 'online', { id: old.id + 100 }));
    assert.equal(profile.run.id, old.id);
    const next = beginProgressionRun(profile, 2, 'online', { id: old.id });
    assert.notEqual(next.id, old.id);
    assert.equal(next.tier, old.tier);
    assert.deepEqual(next.loadout, old.loadout);
    assert.equal(settleRun(profile, old.id, 'cleared'), null);
    assert.deepEqual(
        {
            items: profile.items,
            equipped: profile.equipped,
            clears: profile.clears,
            lastResult: profile.lastResult,
        },
        { items, equipped, clears, lastResult },
    );
    validateProfile(profile);
});

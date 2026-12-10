import assert from 'node:assert/strict';
import test from 'node:test';
import {
    beginRun,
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

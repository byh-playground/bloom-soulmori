import assert from 'node:assert/strict';
import test from 'node:test';
import {
    ProgressionProfile,
    LOOT,
    BASE,
    SLOT,
    RaidLoadout,
    EquipmentFusion,
    EquipmentRoll,
    DEFINITIONS,
    DungeonTier,
    ProfileSchema,
} from '../src/progression/model.js';

test('new saves are empty and fight with the same innate archery, even before first equipment', () => {
    const profile = ProgressionProfile.defaultProfile(4);
    assert.deepEqual(profile.items, []);
    const empty = Object.fromEntries(Object.keys(SLOT).map((slot) => [slot, null]));
    assert.deepEqual(profile.equipped, empty);
    assert.deepEqual(ProgressionProfile.getLoadout(profile), empty);
    assert.equal(RaidLoadout.validateRaidLoadout(empty).power, BASE.power);
    assert.equal(RaidLoadout.validateRaidLoadout(empty).hp, BASE.hp);
    const accessory = issueBow(profile, {
        defId: 'skyRing',
        rarity: 1,
        stats: { crit: { original: 0.04, current: 0.04 }, power: { original: 6, current: 6 } },
    });
    new ProgressionProfile(profile).equipItem(accessory.id);
    assert.equal(
        RaidLoadout.computeProfile(ProgressionProfile.getLoadout(profile)).power,
        BASE.power + 6,
    );
    assert.equal(profile.equipped.weapon, null);
    const bow = issueBow(profile, { stats: { power: { original: 28, current: 28 } } });
    new ProgressionProfile(profile).equipItem(bow.id);
    const ticket = new ProgressionProfile(profile).beginRun(1, 'online');
    assert.equal(RaidLoadout.validateRaidLoadout(ticket.loadout).power, 34);
    assert.equal(ticket.loadout.armor, null);
    assert.doesNotThrow(() => ProfileSchema.validateProfile(JSON.parse(JSON.stringify(profile))));
    assert.throws(() => RaidLoadout.validateRaidLoadout({ ...empty, weapon: undefined }));
    assert.throws(() =>
        RaidLoadout.validateRaidLoadout({ ...empty, weapon: ticket.loadout.accessory }),
    );
});

test('confirmed physical pickups are persistent and idempotent; clearing alone grants no loot', () => {
    const profile = ProgressionProfile.defaultProfile(42);
    const run = new ProgressionProfile(profile).beginRun(1);
    assert.equal(run.seed, 2581720956);
    assert.equal(run.freshLoot, true);
    const first = { receipts: [{ key: 32, rollSeed: 7, rarity: 0 }], firstRoom: true };
    assert.equal(new ProgressionProfile(profile).collectFieldLoot(run.id, first), true);
    assert.equal(new ProgressionProfile(profile).collectFieldLoot(run.id, first), false);
    assert.equal(profile.items.length, 1);
    const result = new ProgressionProfile(profile).settleRun(run.id, 'failed', first);
    assert.deepEqual(result.items, ['i1']);
    assert.equal(new ProgressionProfile(profile).settleRun(run.id, 'failed', first), null);
    assert.equal(profile.clears[0], 0);
    const next = new ProgressionProfile(profile).beginRun(1);
    assert.equal(next.freshLoot, false);
    assert.deepEqual(new ProgressionProfile(profile).settleRun(next.id, 'cleared').items, []);
    assert.equal(profile.clears[0], 1);
    assert.doesNotThrow(() => ProfileSchema.validateProfile(profile));
});

test('the world loot icon always agrees with the collected item slot', () => {
    const profile = ProgressionProfile.defaultProfile(42);
    const run = new ProgressionProfile(profile).beginRun(1);
    const receipts = Array.from({ length: 55 }, (_, i) => ({
        key: 32 + i,
        rollSeed: (Math.imul(i + 1, 2654435761) ^ 0x493a812e) >>> 0,
        rarity: i % 5,
    }));
    new ProgressionProfile(profile).collectFieldLoot(run.id, { receipts });
    const slots = new Set();
    for (const { key, rollSeed, rarity } of receipts) {
        const item = ProgressionProfile.itemOf(profile, profile.run.loot[key]);
        const slot = EquipmentRoll.fieldLootSlot(rollSeed);
        slots.add(slot);
        assert.equal(DEFINITIONS[item.defId].slot, slot);
        assert.equal(item.rarity, rarity);
    }
    assert.equal(slots.size, Object.keys(SLOT).length);
});
test('failure and abandonment grant nothing; a pending run locks equipment', () => {
    for (const outcome of ['failed', 'abandoned']) {
        const profile = ProgressionProfile.defaultProfile(42);
        const run = new ProgressionProfile(profile).beginRun(1);
        assert.throws(() => new ProgressionProfile(profile).equipItem(profile.equipped.weapon));
        assert.deepEqual(new ProgressionProfile(profile).settleRun(run.id, outcome).items, []);
        assert.equal(profile.items.length, 0);
        assert.equal(profile.run, null);
    }
    assert.equal(DungeonTier.tierInfo(6).hp, 121500);
});

function issueBow(profile, options = {}) {
    const item = {
        id: `i${profile.nextId++}`,
        defId: 'windBow',
        tier: 1,
        rarity: 0,
        stats: { power: { original: 20, current: 20 } },
        ...options,
    };
    profile.items.push(item);
    return item;
}

test('nested donor gives half current stats including new options for one slot, deterministic and non-destructive', () => {
    const profile = ProgressionProfile.defaultProfile(42);
    const main = issueBow(profile, {
        defId: 'starterBow',
        stats: { power: { original: 22, current: 24 } },
    });
    new ProgressionProfile(profile).equipItem(main.id);
    // Existing saves start with zero used slots without losing old upgrades.
    assert.equal(main.fusions, undefined);
    const donor = issueBow(profile, {
        defId: 'stormBow',
        rarity: 1,
        fusions: 4,
        stats: {
            power: { original: 20, current: 31 },
            crit: { original: 0.041, current: 0.041 },
            rate: { original: 0, current: 0.12 },
        },
    });
    ProfileSchema.validateProfile(profile);
    const seed = profile.seed;
    const expected = EquipmentFusion.previewFusion(main, donor);
    assert.equal(expected.find((r) => r.id === 'power').to, 39.5);
    assert.equal(EquipmentFusion.fusionSlots(main).used, 0);
    assert.equal(profile.items.length, 2);
    assert.deepEqual(new ProgressionProfile(profile).fuseItem(main.id, donor.id), expected);
    assert.deepEqual(EquipmentFusion.fusionSlots(main), { used: 1, max: 5, remaining: 4 });
    assert.equal(ProgressionProfile.itemOf(profile, donor.id), undefined);
    assert.equal(profile.seed, seed);
    assert.equal(main.stats.power.original, 22);
    assert.equal(main.stats.crit.current, 0.0205);
    assert.deepEqual(main.stats.rate, { original: 0, current: 0.06 });
    assert.equal(main.stats.scatter, undefined, 'donor fixed effects are not transferred');
    const profileAfterReload = JSON.parse(JSON.stringify(profile));
    ProfileSchema.validateProfile(profileAfterReload);
    const battleStats = RaidLoadout.validateRaidLoadout(
        ProgressionProfile.getLoadout(profileAfterReload),
    );
    assert.equal(battleStats.power, 39.5);
    assert.equal(battleStats.rate, 2.06);
});

test('all rarity limits, lower grade donors, cross-slot locks and one remaining slot', () => {
    assert.deepEqual(
        [0, 1, 2, 3, 4].map((rarity) => EquipmentFusion.fusionSlots({ rarity }).max),
        [5, 6, 7, 8, 9],
    );
    const profile = ProgressionProfile.defaultProfile(42);
    const main = issueBow(profile, {
        rarity: 2,
        fusions: 6,
        stats: {
            power: { original: 20, current: 40 },
            crit: { original: 0.06, current: 0.06 },
            rate: { original: 0.2, current: 0.2 },
        },
    });
    const donor = issueBow(profile);
    const worn = issueBow(profile);
    new ProgressionProfile(profile).equipItem(worn.id);
    const head = issueBow(profile, {
        defId: 'skyHood',
        stats: { hp: { original: 10, current: 10 } },
    });
    assert.deepEqual(EquipmentFusion.previewFusion(main, head), []);
    assert.throws(
        () => new ProgressionProfile(profile).fuseItem(main.id, profile.equipped.weapon),
        /장착 중/,
    );
    new ProgressionProfile(profile).fuseItem(main.id, donor.id);
    assert.deepEqual(EquipmentFusion.fusionSlots(main), { used: 7, max: 7, remaining: 0 });
    assert.equal(main.stats.power.current, 50);
    const spared = issueBow(profile);
    assert.throws(() => new ProgressionProfile(profile).fuseItem(main.id, spared.id), /한도/);
    assert.ok(ProgressionProfile.itemOf(profile, spared.id));
    const nextMain = issueBow(profile);
    new ProgressionProfile(profile).fuseItem(nextMain.id, main.id);
    assert.equal(nextMain.fusions, 1);
    assert.equal(nextMain.stats.power.current, 45);
    const ticket = new ProgressionProfile(profile).beginRun(1);
    assert.throws(
        () => new ProgressionProfile(profile).fuseItem(nextMain.id, spared.id),
        /진행 중/,
    );
    new ProgressionProfile(profile).settleRun(ticket.id, 'abandoned');
    ProfileSchema.validateProfile(profile);
});

test('stage progression advances only after a personal clear; reruns do not move the next boss', () => {
    const profile = ProgressionProfile.defaultProfile(42);
    assert.deepEqual(ProgressionProfile.getStageProgress(profile), {
        nextTier: 1,
        completed: false,
    });
    assert.throws(
        () => new ProgressionProfile(profile).beginProgressionRun(2, 'online'),
        /먼저 정복/,
    );
    assert.equal(profile.nextRun, 1);
    for (const outcome of ['failed', 'abandoned', 'cleared']) {
        const run = new ProgressionProfile(profile).beginProgressionRun(undefined, 'online');
        assert.equal(run.tier, 1);
        assert.equal(run.mode, 'online');
        new ProgressionProfile(profile).settleRun(run.id, outcome);
    }
    assert.equal(ProgressionProfile.getStageProgress(profile).nextTier, 2);
    const replay = new ProgressionProfile(profile).beginProgressionRun(1, 'local');
    assert.equal(replay.tier, 1);
    new ProgressionProfile(profile).settleRun(replay.id, 'cleared');
    assert.equal(ProgressionProfile.getStageProgress(profile).nextTier, 2);
    const second = new ProgressionProfile(profile).beginProgressionRun();
    assert.equal(second.tier, 2);
    new ProgressionProfile(profile).settleRun(second.id, 'cleared');
    assert.equal(ProgressionProfile.getStageProgress(profile).nextTier, 3);
});

test('legacy out-of-order clears remain and the final stage remains replayable', () => {
    const profile = ProgressionProfile.defaultProfile(42);
    const legacy = new ProgressionProfile(profile).beginRun(2);
    new ProgressionProfile(profile).settleRun(legacy.id, 'cleared');
    assert.equal(ProgressionProfile.getStageProgress(profile).nextTier, 1);
    const first = new ProgressionProfile(profile).beginProgressionRun();
    new ProgressionProfile(profile).settleRun(first.id, 'cleared');
    assert.equal(ProgressionProfile.getStageProgress(profile).nextTier, 3);
    for (let tier = 3; tier <= LOOT.tiers; tier++) {
        const run = new ProgressionProfile(profile).beginProgressionRun();
        assert.equal(run.tier, tier);
        new ProgressionProfile(profile).settleRun(run.id, 'cleared');
    }
    assert.deepEqual(ProgressionProfile.getStageProgress(profile), {
        nextTier: LOOT.tiers,
        completed: true,
    });
    assert.equal(new ProgressionProfile(profile).beginProgressionRun().tier, LOOT.tiers);
});

test('an unresumable online attempt can be replaced without losing progress or paying old rewards', () => {
    const profile = ProgressionProfile.defaultProfile(42);
    new ProgressionProfile(profile).settleRun(
        new ProgressionProfile(profile).beginRun(1).id,
        'cleared',
    );
    const old = new ProgressionProfile(profile).beginProgressionRun(2, 'online');
    const { items, equipped, clears, lastResult } = structuredClone(profile);
    assert.throws(() =>
        new ProgressionProfile(profile).beginProgressionRun(2, 'online', { id: old.id + 100 }),
    );
    assert.equal(profile.run.id, old.id);
    const next = new ProgressionProfile(profile).beginProgressionRun(2, 'online', { id: old.id });
    assert.notEqual(next.id, old.id);
    assert.equal(next.tier, old.tier);
    assert.deepEqual(next.loadout, old.loadout);
    assert.equal(new ProgressionProfile(profile).settleRun(old.id, 'cleared'), null);
    assert.deepEqual(
        {
            items: profile.items,
            equipped: profile.equipped,
            clears: profile.clears,
            lastResult: profile.lastResult,
        },
        { items, equipped, clears, lastResult },
    );
    ProfileSchema.validateProfile(profile);
});

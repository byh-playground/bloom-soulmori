import assert from 'node:assert/strict';
import test from 'node:test';
import { GearMenuView, GearForgeAvailability, GearStatPreview } from '../src/ui/menu-gear-views.js';
import {
    ProgressionProfile,
    EquipmentRoll,
    DEFINITIONS,
    EquipmentFusion,
} from '../src/progression/model.js';

test('equipment view previews a legal fusion without mutating progression state', () => {
    const profile = ProgressionProfile.defaultProfile(4242);
    const run = new ProgressionProfile(profile).beginProgressionRun(1, 'local');
    const receipts = [];
    for (let seed = 1; receipts.length < 3; seed++) {
        if (EquipmentRoll.fieldLootSlot(seed) === 'weapon')
            receipts.push({ key: 32 + receipts.length, rarity: 1, rollSeed: seed });
    }
    const { items } = new ProgressionProfile(profile).settleRun(run.id, 'cleared', { receipts });
    const selected = ProgressionProfile.itemOf(profile, items[0]);
    const before = JSON.stringify(profile);
    assert.ok(GearForgeAvailability.hasFusionMaterials(profile));
    assert.ok(
        GearForgeAvailability.canForge(profile, selected, EquipmentFusion.fusionSlots(selected)),
    );
    assert.match(GearMenuView.gearActions(profile, selected, false), /data-forge-main="[^"]+" >/);
    assert.match(
        GearMenuView.gearActions(profile, selected, true),
        /data-forge-main="[^"]+" disabled>/,
    );
    const stats = GearStatPreview.gearComparisonStats(profile, selected);
    assert.ok(stats.some(({ key }) => key === DEFINITIONS[selected.defId].base));
    assert.match(
        GearMenuView.gearComparison(profile, selected, 2),
        /gear-deltas|gear-current-only/,
    );
    assert.doesNotMatch(GearMenuView.gearOverview(profile, 'weapon', '<img>'), /<span><img>/);
    assert.equal(JSON.stringify(profile), before);
});

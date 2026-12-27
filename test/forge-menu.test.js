import { GearMenuSelection } from '../src/ui/gear-menu-selection.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { ProgressionProfile, EquipmentRoll } from '../src/progression/model.js';
import { EquipmentMenuPages } from '../src/ui/menu-equipment-pages.js';

test('forge menu hides the result until material selection, then renders preview and committed gain', () => {
    const profile = ProgressionProfile.defaultProfile(4242);
    const run = new ProgressionProfile(profile).beginProgressionRun(1, 'local');
    const receipts = [];
    for (let seed = 1; receipts.length < 3; seed++) {
        if (EquipmentRoll.fieldLootSlot(seed) === 'weapon')
            receipts.push({ key: 32 + receipts.length, rarity: 1, rollSeed: seed });
    }
    const { items } = new ProgressionProfile(profile).settleRun(run.id, 'cleared', { receipts });
    const state = new GearMenuSelection();
    state.selectMain(items[0]);
    const shell = { innerHTML: '', querySelector: () => null };
    new EquipmentMenuPages(shell, state).renderForgeMenu(profile, '', false);
    assert.doesNotMatch(shell.innerHTML, /forge-result-title|undefined/);
    assert.match(shell.innerHTML, /재료를 골라 주세요/);
    state.toggleDonor(items[1]);
    new EquipmentMenuPages(shell, state).renderForgeMenu(profile, '', false);
    assert.match(shell.innerHTML, /합성 결과/);
    assert.match(shell.innerHTML, /1개 소모/);
    assert.match(shell.innerHTML, /data-confirm-forge class="primary"/);
    state.finishForge(new ProgressionProfile(profile).fuseItem(state.main, state.donor));
    new EquipmentMenuPages(shell, state).renderForgeMenu(profile, '', false);
    assert.match(shell.innerHTML, /forge-panel forge-result/);
    assert.match(shell.innerHTML, /합성 완료/);
    assert.equal(profile.items.length, 2);
});

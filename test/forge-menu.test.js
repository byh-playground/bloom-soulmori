import assert from 'node:assert/strict';
import test from 'node:test';
import {
    beginProgressionRun,
    defaultProfile,
    fieldLootSlot,
    fuseItem,
    settleRun,
} from '../src/progression/model.js';
import { renderForgeMenu } from '../src/ui/menu-equipment-pages.js';

test('forge menu hides the result until material selection, then renders preview and committed gain', () => {
    const profile = defaultProfile(4242);
    const run = beginProgressionRun(profile, 1, 'local');
    const receipts = [];
    for (let seed = 1; receipts.length < 3; seed++) {
        if (fieldLootSlot(seed) === 'weapon')
            receipts.push({ key: 32 + receipts.length, rarity: 1, rollSeed: seed });
    }
    const { items } = settleRun(profile, run.id, 'cleared', { receipts });
    const state = { slot: 'weapon', main: items[0], donor: null, donorPage: 0, forgeResult: null };
    const shell = { innerHTML: '', querySelector: () => null };
    renderForgeMenu(shell, profile, state, '', false);
    assert.doesNotMatch(shell.innerHTML, /forge-result-title|undefined/);
    assert.match(shell.innerHTML, /재료를 골라 주세요/);
    state.donor = items[1];
    renderForgeMenu(shell, profile, state, '', false);
    assert.match(shell.innerHTML, /합성 결과/);
    assert.match(shell.innerHTML, /1개 소모/);
    assert.match(shell.innerHTML, /data-confirm-forge class="primary"/);
    state.forgeResult = fuseItem(profile, state.main, state.donor);
    state.donor = null;
    renderForgeMenu(shell, profile, state, '', false);
    assert.match(shell.innerHTML, /forge-panel forge-result/);
    assert.match(shell.innerHTML, /합성 완료/);
    assert.equal(profile.items.length, 2);
});

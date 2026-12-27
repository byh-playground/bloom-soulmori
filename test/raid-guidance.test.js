import assert from 'node:assert/strict';
import test from 'node:test';
import { createRaidGuidance } from '../src/ui/raid-hud.js';
import { RaidCombatRules } from '../src/raid/simulation/rules.js';
import { BASE } from '../src/progression/model.js';

test('first raid teaches the first volley and revival, then prioritizes safety before rescue', () => {
    const combat = RaidCombatRules.createCombatRules();
    const guide = createRaidGuidance(true, combat.scatterEvery);
    const player = { id: 0, hp: 100, participant: { phase: 'alive', profile: BASE } };
    const state = { player, inRange: true, ready: true, hasRemnants: false, souls: 0 };
    assert.match(guide(state, false), /자동 사격/);
    assert.equal(createRaidGuidance(false, combat.scatterEvery)(state, false), '');
    player.lastShotScatter = true;
    assert.equal(guide(state, false), '');
    player.lastShotScatter = false;
    assert.equal(guide(state, false), '');

    state.souls = 1;
    player.hp = 0;
    player.participant.phase = 'reviving';
    assert.match(guide(state, true), /영혼/);
    player.hp = 100;
    player.participant.phase = 'alive';
    assert.match(guide(state, false), /10초/);
    player.lastShotScatter = true;
    assert.equal(guide(state, false), '');

    state.inRange = false;
    state.hasRemnants = true;
    assert.equal(guide(state, true), '');
    assert.match(guide(state, false), /대시/);
    state.ready = false;
    assert.doesNotMatch(guide(state, false), /대시/);
    assert.match(guide(state, false), /회수/);
    state.hasRemnants = false;
    assert.equal(guide(state, true), '');
    assert.match(guide(state, false), /사거리 밖/);
    state.outcome = 'cleared';
    assert.equal(guide(state, false), '');
});

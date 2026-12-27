import { RaidAuthorityClock } from '../src/raid/simulation/raid-clock.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from '../src/vendor/three/three.module.js';
import { RaidAuthorityState } from '../src/raid/simulation/raid-authority-state.js';
import { RaidEncounter } from '../src/raid/simulation/raid-encounter-state.js';
import { RaidAuthorityStep } from '../src/raid/simulation/raid-tick.js';
import { RaidCombatStep } from '../src/raid/raid-combat-step.js';
import { DT } from '../src/raid/simulation/rules.js';
import { BOSS_POSES, RaidCheckpointImage } from '../src/raid/checkpoint.js';
import { BossRigProbeReader } from '../src/raid/boss-motion.js';

function encounterSeed(dungeonTier) {
    const options = { dungeonTier, launchSeed: 271828 };
    const authority = new RaidAuthorityState(options);
    return { ...options, form: authority.form };
}

test('headless raid encounter uses the same checkpoint and contact transforms at every tier', () => {
    for (let tier = 1; tier <= 6; tier++) {
        const probeReader = new BossRigProbeReader(THREE);
        const options = encounterSeed(tier);
        const headless = new RaidEncounter(THREE, options);
        const presented = new RaidEncounter(THREE, {
            ...options,
            makePart: () => new THREE.Mesh(),
        });
        assert.equal(headless.boss.hp, presented.boss.hp);
        assert.equal(headless.boss.patternSeed, options.launchSeed);
        assert.equal(headless.limitTicks, 12000);
        assert.equal(headless.lootTicks, 160);
        for (const phase of ['WINDUP', 'ACTIVE', 'RECOVER']) {
            for (const state of [headless, presented]) {
                state.giant.animate({ kind: 'SLAM', phase, t: 0.5, seconds: 2 });
            }
            assert.deepEqual(
                BOSS_POSES.map((part) => RaidCheckpointImage.capturePose(headless.boss[part])),
                BOSS_POSES.map((part) => RaidCheckpointImage.capturePose(presented.boss[part])),
            );
            assert.deepEqual(
                probeReader.snapshot(headless.boss.root, headless.giant.probes),
                probeReader.snapshot(presented.boss.root, presented.giant.probes),
            );
        }
    }
});

test('online terminal state records the authoritative tick without invoking offline effects', () => {
    const { raid } = new RaidEncounter(THREE, encounterSeed(1));
    const events = [];
    const finishRaid = raid.completion({
        online: true,
        readAuthorityTick: () => 212,
        onFinished: () => events.push('finish'),
        onOfflineFinish: () => assert.fail('online rewards must wait for confirmation'),
    });
    finishRaid('cleared');
    finishRaid('failed', 'timeout');
    assert.equal(raid.finishedAt, 212);
    assert.equal(raid.status, 'cleared');
    assert.equal(raid.resultClock, 0);
    assert.deepEqual(events, ['finish']);
});

function makeStepOptions() {
    return {
        raid: { status: 'playing', lootUntil: null },
        clock: new RaidAuthorityClock(),
        players: new Map(),
        units: [],
        updateBoss() {},
        archerCrowd: {
            units: [],
            livingUnits: () => [],
        },
        advanceArrows() {},
        advanceSeeds() {},
        advanceDungeonDoor() {},
        limitTicks: 12000,
        mainSoulRevival: { players: new Map() },
        advanceSoulRemnants() {},
    };
}

test('authority-only and presented ticks advance the same clock; replay skips presentation', () => {
    const authority = makeStepOptions();
    const visual = makeStepOptions();
    const calls = [];
    let replaying = false;
    const step = new RaidAuthorityStep(authority);
    const drawStep = new RaidCombatStep({
        ...visual,
        isReplaying: () => replaying,
        advanceEffects: (dt) => calls.push(['effects', dt]),
        updatePresentation: (dt) => calls.push(['view', dt]),
        updateRaidHud: (value) => calls.push(['hud', value]),
    });
    step.advance([]);
    drawStep.advance([]);
    assert.deepEqual(calls, [
        ['effects', DT],
        ['view', DT],
        ['hud', true],
    ]);
    replaying = true;
    step.advance([]);
    drawStep.advance([]);
    assert.equal(authority.clock.simTick, visual.clock.simTick);
    assert.equal(authority.clock.simTimeMs, visual.clock.simTimeMs);
    assert.equal(authority.clock.simTick, 2);
    assert.deepEqual(calls, [
        ['effects', DT],
        ['view', DT],
        ['hud', true],
    ]);
});

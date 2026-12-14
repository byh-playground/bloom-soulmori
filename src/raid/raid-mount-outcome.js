import { createRaidOutcome } from './raid-outcome.js';
import { createBossHitEffects } from './boss-hit-effects.js';
import { BOSS_DEPTH } from '../dungeon/route.js';
import { SHOT } from './archer-specialties.js';
import { time } from './rules.js';
import * as THREE from 'three';
import { resolveBossDamage } from './raid-mount-shared.js';

// Owns boss health resolution and the result/progression boundary.
function damageBoss(
    mountState,
    dmg,
    hitPos,
    attacker,
    isScatter = false,
    shot = SHOT.normal,
    volley = null,
) {
    if (mountState.encounter.raid.status !== 'playing' || mountState.encounter.boss.hp <= 0) return;
    const exposed =
        mountState.foundation.charge &&
        mountState.encounter.boss.action?.kind === 'LEAP' &&
        mountState.encounter.boss.action.phase === 'RECOVER';
    const boosted = mountState.encounter.boss.state === 'DOWN' || exposed;
    const damage = resolveBossDamage(dmg, boosted, volley);
    if (damage <= 0) return;
    const dealt = Math.min(mountState.encounter.boss.hp, damage);
    mountState.encounter.boss.hp = Math.max(0, mountState.encounter.boss.hp - damage);
    attacker.participant.contribute(dealt);
    const localHit = attacker === mountState.population.player;
    const impact = mountState.outcome.bossHitEffects.playSound(
        attacker,
        localHit,
        mountState.population.player.id,
        shot,
        volley,
    );
    if (mountState.encounter.boss.state !== 'DOWN') {
        mountState.encounter.boss.staggerDamage = Math.min(
            mountState.encounter.boss.maxHp * mountState.foundation.COMBAT.stagger.fraction,
            mountState.encounter.boss.staggerDamage + damage * (isScatter ? 1.25 : 0.85),
        );
    }
    if (attacker.isPlayer && isScatter && mountState.encounter.boss.hitReaction <= 0)
        mountState.encounter.boss.hitReaction = time.start(40);

    mountState.outcome.bossHitEffects.breakArmor();
    if (
        !mountState.encounter.boss.phase2 &&
        mountState.encounter.boss.hp <= mountState.encounter.boss.maxHp * 0.55 &&
        mountState.encounter.boss.hp > 0
    ) {
        mountState.encounter.boss.phase2 = true;
        mountState.outcome.bossHitEffects.showPhaseChange();
    }
    mountState.outcome.bossHitEffects.showImpact(
        hitPos,
        attacker,
        localHit,
        mountState.population.player.id,
        isScatter,
        shot,
        volley,
        impact,
        dealt,
    );
    if (mountState.encounter.boss.hp === 0) mountState.outcome.finishBoss();
}

function finishBoss(mountState) {
    mountState.encounter.boss.state = 'DEAD';
    mountState.encounter.boss.action = null;
    mountState.encounter.boss.stateTimer = 0;
    mountState.encounter.telegraph.visible = false;
    mountState.visual.triggerShake(1.1);
    mountState.visual.spawnShockwaveRing(mountState.encounter.boss.root.position, 10, 0xfbbf24);
    mountState.visual.spawnDebris(
        mountState.encounter.boss.root.position.clone().add(new THREE.Vector3(0, 3, 0)),
        0xfbbf24,
        42,
        15,
    );
    if (!mountState.options.onlineConfig) {
        mountState.visual.spawnComicText(
            mountState.encounter.boss.root.position.clone().add(new THREE.Vector3(0, 4, 0)),
            mountState.foundation.encounter.name + ' 토벌!',
            '#fde047',
            '28px',
        );
    }
    if (mountState.dungeon.fieldLoot) {
        mountState.dungeon.fieldLoot.boss(
            BOSS_DEPTH,
            mountState.dungeon.dungeon.constrain(mountState.encounter.boss.root.position.clone()),
            mountState.population.clock.simTick,
        );
        mountState.encounter.raid.lootUntil =
            mountState.population.clock.simTick + mountState.encounter.lootTicks;
    } else mountState.outcome.finishRaid('cleared');
}

export function bindOutcomePorts(mountState) {
    mountState.outcome.damageBoss = damageBoss.bind(null, mountState);
    mountState.outcome.finishBoss = finishBoss.bind(null, mountState);
}

export function bindRaidOutcome(mountState) {
    mountState.outcome.archerImpact = {
        [SHOT.heavy]: { sound: 'heavyHit', color: 0xffd477, text: '#ffe29a', count: 5, force: 8 },
        [SHOT.seed]: { sound: 'seedHit', color: 0xbbf78a, text: '#e2ffc1', count: 2, force: 4 },
        [SHOT.burst]: { sound: 'quickHit', color: 0xa3edff, text: '#bcefff', count: 2, force: 5 },
        seedBurst: { sound: 'seedBurst', color: 0xa3e635, text: '#d9f99d', count: 6, force: 5 },
    };
    mountState.outcome.bossHitEffects = createBossHitEffects(THREE, {
        boss: mountState.encounter.boss,
        form: mountState.foundation.form,
        encounter: mountState.foundation.encounter,
        preview: mountState.options.preview,
        archerImpact: mountState.outcome.archerImpact,
        chestMain: mountState.encounter.chestMain,
        cue: mountState.foundation.cue,
        spawnDebris: mountState.visual.spawnDebris,
        spawnComicText: mountState.visual.spawnComicText,
        triggerShake: mountState.visual.triggerShake,
        flashMesh: mountState.visual.flashMesh,
        spawnShockwaveRing: mountState.visual.spawnShockwaveRing,
    });
    ({
        finishRaid: mountState.outcome.finishRaid,
        settlement: mountState.outcome.settlement,
        settlementFacts: mountState.outcome.settlementFacts,
        showRaidResult: mountState.outcome.showRaidResult,
    } = createRaidOutcome({
        units: () => mountState.population.units,
        readPlayer: () => mountState.population.player,
        raid: mountState.encounter.raid,
        boss: mountState.encounter.boss,
        fieldLoot: mountState.dungeon.fieldLoot,
        destroyEmotes: mountState.population.destroyEmotes,
        cue: mountState.foundation.cue,
        finalize() {
            mountState.encounter.finaleClock.started = performance.now();
            mountState.encounter.finaleClock.lastFrame = mountState.encounter.finaleClock.started;
        },
        finale: mountState.encounter.finale,
        settings: mountState.foundation.settings,
        settingsToggle: mountState.foundation.settingsToggle,
        resetInputs: () => mountState.controls.resetInputs(),
        dungeon: mountState.dungeon.dungeon,
        dungeonTier: mountState.options.dungeonTier,
        updateRaidHud: () => mountState.controls.updateRaidHud(),
        telegraph: mountState.encounter.telegraph,
        sweepWind: mountState.encounter.sweepWind,
        onlineConfig: mountState.options.onlineConfig,
        readAuthorityTick: () => mountState.foundation.authorityTick,
        activeRun: mountState.options.activeRun,
        isRestoring: () => mountState.foundation.restoring,
        completeProductRaid: mountState.options.completeProductRaid,
        resultRaidAction: mountState.options.resultRaidAction,
        readonlyTile: mountState.options.readonlyTile,
        getItem: mountState.options.getItem,
        reloadAfterConflict: mountState.options.reloadAfterConflict,
        readOnline: () => mountState.foundation.online,
        preview: mountState.options.preview,
        rehearsal: mountState.options.rehearsal,
        retryProductRaid: mountState.options.retryProductRaid,
        showStatus: mountState.options.showStatus,
        routeTo: mountState.options.routeTo,
        appMode: mountState.options.appMode,
        readView: () => mountState.controls.view,
        readConfirmedLoot: () => mountState.dungeon.confirmedLoot,
    }));
}

import { RaidOutcomeView } from './raid-outcome.js';
import { BossHitEffects } from './boss-hit-effects.js';
import { RaidBossDamage, RaidBossDefeat } from './raid-boss-damage.js';
import { SHOT } from './simulation/archer-specialties.js';
import * as THREE from '../vendor/three/three.module.js';

export class RaidOutcomeMount {
    bindRaidOutcome({ controls, dungeon, encounter, foundation, options, population, visual }) {
        const outcome = this;

        this.bindHitEffects({ outcome, encounter, visual, foundation, options });
        ({
            finishRaid: outcome.finishRaid,
            settlement: outcome.settlement,
            settlementFacts: outcome.settlementFacts,
            showRaidResult: outcome.showRaidResult,
        } = new RaidOutcomeView({
            units: () => population.units,
            readPlayer: () => population.player,
            raid: encounter.raid,
            boss: encounter.boss,
            fieldLoot: dungeon.fieldLoot,
            destroyEmotes: () => population.destroyEmotes(),
            cue: foundation.cue,
            finalize() {
                encounter.finaleClock.started = performance.now();
                encounter.finaleClock.lastFrame = encounter.finaleClock.started;
            },
            finale: encounter.finale,
            settings: foundation.settings,
            settingsToggle: foundation.settingsToggle,
            resetInputs: () => controls.resetInputs(),
            dungeon: dungeon.dungeon,
            dungeonTier: options.dungeonTier,
            updateRaidHud: () => controls.updateRaidHud(),
            telegraph: encounter.telegraph,
            sweepWind: encounter.sweepWind,
            onlineConfig: options.onlineConfig,
            readAuthorityTick: () => foundation.authorityTick,
            activeRun: options.activeRun,
            isRestoring: () => foundation.restoring,
            completeProductRaid: options.completeProductRaid,
            resultRaidAction: options.resultRaidAction,
            readonlyTile: options.readonlyTile,
            getItem: options.getItem,
            reloadAfterConflict: options.reloadAfterConflict,
            readOnline: () => foundation.online,
            preview: options.preview,
            rehearsal: options.rehearsal,
            retryProductRaid: options.retryProductRaid,
            showStatus: options.showStatus,
            routeTo: options.routeTo,
            returnToCommunity: options.returnToCommunity,
            appMode: options.appMode,
            readView: () => controls.view,
            readConfirmedLoot: dungeon.lootHistory.readConfirmedLoot.bind(dungeon.lootHistory),
        }));
        this.wireBossDamage({
            outcome,
            encounter,
            visual,
            foundation,
            population,
            dungeon,
            options,
        });
    }
    bindHitEffects({ encounter, visual, foundation, options }) {
        const outcome = this;

        outcome.archerImpact = {
            [SHOT.heavy]: {
                sound: 'heavyHit',
                color: 0xffd477,
                text: '#ffe29a',
                count: 5,
                force: 8,
            },
            [SHOT.seed]: { sound: 'seedHit', color: 0xbbf78a, text: '#e2ffc1', count: 2, force: 4 },
            [SHOT.burst]: {
                sound: 'quickHit',
                color: 0xa3edff,
                text: '#bcefff',
                count: 2,
                force: 5,
            },
            seedBurst: { sound: 'seedBurst', color: 0xa3e635, text: '#d9f99d', count: 6, force: 5 },
        };
        outcome.bossHitEffects = new BossHitEffects(THREE, {
            boss: encounter.boss,
            form: foundation.form,
            encounter: foundation.encounter,
            preview: options.preview,
            archerImpact: outcome.archerImpact,
            chestMain: encounter.chestMain,
            cue: foundation.cue,
            spawnDebris: visual.spawnDebris,
            spawnComicText: visual.spawnComicText,
            triggerShake: visual.triggerShake,
            flashMesh: visual.flashMesh,
            spawnShockwaveRing: visual.spawnShockwaveRing,
        });
    }
    wireBossDamage({ encounter, visual, foundation, population, dungeon, options }) {
        const outcome = this;

        const defeat = new RaidBossDefeat({
            boss: encounter.boss,
            raid: encounter.raid,
            telegraph: encounter.telegraph,
            triggerShake: visual.triggerShake,
            spawnShockwaveRing: visual.spawnShockwaveRing,
            spawnDebris: visual.spawnDebris,
            online: Boolean(options.onlineConfig),
            spawnComicText: visual.spawnComicText,
            bossName: foundation.encounter.name,
            fieldLoot: dungeon.fieldLoot,
            constrainLoot: (position) => dungeon.dungeon.constrain(position),
            readSimTick: () => population.clock.simTick,
            lootTicks: encounter.lootTicks,
            finishRaid: outcome.finishRaid,
        });
        outcome.finishBoss = defeat.finish.bind(defeat);
        const damage = new RaidBossDamage({
            boss: encounter.boss,
            raid: encounter.raid,
            charge: foundation.charge,
            readPlayer: () => population.player,
            hitEffects: outcome.bossHitEffects,
            staggerFraction: foundation.COMBAT.stagger.fraction,
            finishBoss: outcome.finishBoss,
        });
        outcome.damageBoss = damage.hit.bind(damage);
    }
}

import { ResonanceCast } from './simulation/resonance-cast.js';
import { ArrowImpactResolver } from './arrow-impact.js';
import { BowVolley } from './bow-volley.js';
import { ArrowPresentation } from './arrow-presentation.js';
import { PresentedProjectileAuthority } from './raid-arrow-projectiles.js';
import { BowTargeting, BossSeeds, DungeonHits } from './raid-weapon-actions.js';
import * as THREE from '../vendor/three/three.module.js';

export class RaidWeaponMount {
    prepareArrowPool({ visual, encounter }) {
        const weapons = this;

        weapons.arrowPresentation = new ArrowPresentation(THREE, visual.scene, visual.makeBox);
        weapons.projectiles = new PresentedProjectileAuthority({
            clamp: encounter.clamp,
            planarDistance: encounter.planarDistance,
            actors: visual.actors,
            arrows: visual.arrows,
        });
    }
    bindWeaponActions({ dungeon, encounter, population, options, visual, outcome, foundation }) {
        const weapons = this;

        const targeting = new BowTargeting({
            dungeon: dungeon.dungeon,
            boss: encounter.boss,
            planarDistance: encounter.planarDistance,
            nearestBody: dungeon.nearestBody,
            bowVolley: weapons.bowVolley,
            clock: population.clock,
        });
        weapons.findBowTarget = targeting.findBowTarget.bind(targeting);
        weapons.fireBowVolley = targeting.fireBowVolley.bind(targeting);
        const seeds = new BossSeeds({
            boss: encounter.boss,
            raid: encounter.raid,
            armor: encounter.tierCombat.armor,
            preview: options.preview,
            spawnDebris: visual.spawnDebris,
            spawnComicText: visual.spawnComicText,
            damageBoss: outcome.damageBoss,
            players: population.players,
        });
        weapons.burstSeed = seeds.burstSeed.bind(seeds);
        weapons.advanceSeeds = seeds.advanceSeeds.bind(seeds);
        const hits = new DungeonHits({
            dungeon: dungeon.dungeon,
            fieldLoot: dungeon.fieldLoot,
            clock: population.clock,
            players: population.players,
            spawnDebris: visual.spawnDebris,
            spawnComicText: visual.spawnComicText,
            readPlayer: () => population.player,
            cue: foundation.cue,
            units: population.units,
        });
        weapons.hitDungeonMob = hits.hitDungeonMob.bind(hits);
        weapons.burstDungeonSeed = hits.burstDungeonSeed.bind(hits);
        weapons.hitDungeonTrap = hits.hitDungeonTrap.bind(hits);
    }
    prepareBowAttacks({ dungeon, encounter, foundation, options, outcome, population, visual }) {
        const weapons = this;

        weapons.bowVolley = new BowVolley(THREE, {
            combat: foundation.COMBAT,
            player: () => population.player,
            preview: options.preview,
            archerImpact: outcome.archerImpact,
            spawnArrowProjectile: weapons.projectiles.spawnArrowProjectile,
            cue: foundation.cue,
            triggerShake: visual.triggerShake,
            spawnShockwaveRing: visual.spawnShockwaveRing,
            spawnDebris: visual.spawnDebris,
        });
        this.bindWeaponActions({
            weapons,
            dungeon,
            encounter,
            population,
            options,
            visual,
            outcome,
            foundation,
        });
        const resonance = new ResonanceCast(THREE, {
            boss: encounter.boss,
            dungeon: dungeon.dungeon,
            units: population.units,
            nearestBody: dungeon.nearestBody,
            isSoulEmerging: population.isSoulEmerging,
            tierCombat: encounter.tierCombat,
            spawnArrowProjectile: weapons.projectiles.spawnArrowProjectile,
        });
        weapons.fireResonance = resonance.fire.bind(resonance);
        const impacts = new ArrowImpactResolver({
            dungeon: dungeon.dungeon,
            campaignRng: foundation.campaignRng,
            archerImpact: outcome.archerImpact,
            hitDungeonMob: weapons.hitDungeonMob,
            projectiles: weapons.projectiles,
            burstDungeonSeed: weapons.burstDungeonSeed,
            boss: encounter.boss,
            players: population.players,
            readPlayer: () => population.player,
            spawnDebris: visual.spawnDebris,
            spawnShockwaveRing: visual.spawnShockwaveRing,
            isReplaying: () => foundation.replayingRaid,
            stuckArrows: dungeon.stuckArrows,
            burstSeed: weapons.burstSeed,
            damageBoss: outcome.damageBoss,
            units: population.units,
            planarDistance: encounter.planarDistance,
            nearestBody: dungeon.nearestBody,
            combat: foundation.COMBAT,
            tierCombat: encounter.tierCombat,
            preview: options.preview,
            spawnComicText: visual.spawnComicText,
            creature: encounter.creature,
        });
        weapons.resolveArrowImpact = impacts.resolve.bind(impacts);
    }
}

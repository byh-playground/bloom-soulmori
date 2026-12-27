import { ArcherDamage } from './archer-damage.js';
import { RaidBossCasts } from './simulation/boss-casts.js';
import { VolleyVisuals } from './volley-visuals.js';
import { BossContacts } from './simulation/raid-boss-contacts.js';
import { BossSweepPresentation } from './raid-sweep-presentation.js';
import { BossVolleyWarnings, BossVolleyLanding } from './raid-volley-ports.js';

export class RaidAttackMount {
    resetArcherAction = (unit) => unit.resetAction();
    bindBossSweep({ encounter, foundation }) {
        const attacks = this;

        const sweep = new BossSweepPresentation({
            boss: encounter.boss,
            sweepWind: encounter.sweepWind,
            windVertices: encounter.windVertices,
            windGeometry: encounter.windGeometry,
            segments: encounter.WIND_SEGMENTS,
            sweepHalfAngleRad: foundation.COMBAT.sweepHalfAngleRad,
        });
        attacks.sweptWindInterval = sweep.sweptWindInterval.bind(sweep);
        attacks.showSweepWind = sweep.showSweepWind.bind(sweep);
        attacks.submitSweepWind = sweep.submitSweepWind.bind(sweep);
        attacks.applyProjectedSweep = sweep.applyProjectedSweep.bind(sweep);
        attacks.readProjectedSweep = sweep.readProjectedSweep.bind(sweep);
    }
    bindBossCastAndDamage({
        combat,
        dungeon,
        encounter,
        foundation,
        options,
        outcome,
        population,
        visual,
    }) {
        const attacks = this;

        attacks.livingUnits = () =>
            population.units.filter((u) => u.hp > 0 && !population.isSoulEmerging(u));
        const casts = new RaidBossCasts(
            {
                THREE,
                boss: encounter.boss,
                toward: encounter.toward,
                planarDistance: encounter.planarDistance,
                clamp: encounter.clamp,
                combat: foundation.COMBAT,
                charge: foundation.charge,
                twins: foundation.twins,
                players: population.players,
                form: foundation.form,
                telegraph: encounter.telegraph,
                wave: foundation.wave,
                cue: foundation.cue,
                sweepWind: encounter.sweepWind,
            },
            {
                id: () => population.clock.castSequence,
                nextCast: () => population.clock.nextCast(),
            },
        );
        attacks.showWarning = casts.showWarning.bind(casts);
        attacks.nextPattern = casts.nextPattern.bind(casts);
        attacks.beginBossPattern = casts.beginBossPattern.bind(casts);
        this.#bindArcherDamage({
            combat,
            encounter,
            foundation,
            options,
            outcome,
            population,
            visual,
        });
        const contacts = new BossContacts({
            boss: encounter.boss,
            livingUnits: attacks.livingUnits,
            planarDistance: encounter.planarDistance,
            secondBoar: dungeon.secondBoar,
            hitUnit: attacks.hitUnit,
            wrapAngle: encounter.wrapAngle,
            sweptWindInterval: attacks.sweptWindInterval,
        });
        attacks.nearestUnit = contacts.nearestUnit.bind(contacts);
        attacks.hitCharge = contacts.hitCharge.bind(contacts);
        attacks.hitBossArea = contacts.hitBossArea.bind(contacts);
        attacks.hitSweptArms = contacts.hitSweptArms.bind(contacts);
    }
    #bindArcherDamage({ combat, encounter, foundation, options, outcome, population, visual }) {
        const attacks = this;
        const damage = new ArcherDamage({
            readPlayer: () => population.player,
            readTick: () => population.clock.simTick,
            deathFx: encounter.deathFx,
            units: population.units,
            soulWisps: population.soulWisps,
            isRestoring: () => foundation.restoring,
            isReplaying: () => foundation.replayingRaid,
            screenEffects: visual.screenEffects,
            triggerShake: visual.triggerShake,
            spawnDebris: visual.spawnDebris,
            cue: foundation.cue,
            spawnUserSoulAtPlayer: population.spawnUserSoulAtPlayer,
            removeOwnedUnits: (...args) => combat.removeOwnedUnits(...args),
            raid: encounter.raid,
            players: population.players,
            finishRaid: outcome.finishRaid,
            spawnSoulBurst: population.spawnSoulBurst,
            spawnSoulWisp: population.spawnSoulWisp,
            isSoulEmerging: population.isSoulEmerging,
            preview: options.preview,
            boss: encounter.boss,
            spawnComicText: visual.spawnComicText,
            tierCombat: encounter.tierCombat,
            toward: encounter.toward,
            combat: foundation.COMBAT,
            flashMesh: visual.flashMesh,
        });
        attacks.hitUnit = damage.hitUnit.bind(damage);
        attacks.killArcher = damage.killArcher.bind(damage);
    }
    bindBossActionClock({ encounter, foundation, options, population, visual }) {
        const attacks = this;

        const impactColor = {
            bear: 0xffbd35,
            boar: 0xff9c4e,
            toad: 0x43edd5,
            wyvern: 0x72dfff,
            twins: 0xffbd63,
            storm: 0xb9a2ff,
        }[foundation.form];
        if (visual.scene) {
            const volleyPainter = new VolleyVisuals(THREE, visual.scene, foundation.form);
            const drawVolleyOwner = new BossVolleyWarnings({
                raid: encounter.raid,
                reducedMotion: visual.reducedMotion,
                preview: options.preview,
                referenceArt: visual.referenceArt,
                scene: visual.scene,
                drawShots: volleyPainter.draw.bind(volleyPainter),
            });
            attacks.drawVolley = drawVolleyOwner.drawVolley.bind(drawVolleyOwner);
        }
        const landVolleyOwner = new BossVolleyLanding({
            raid: encounter.raid,
            hitBossArea: attacks.hitBossArea,
            spawnBossImpact: visual.spawnBossImpact,
            spawnDebris: visual.spawnDebris,
            triggerShake: visual.triggerShake,
            impactColor,
        });
        const landVolley = landVolleyOwner.landVolley.bind(landVolleyOwner);
        const runtime = {
            THREE,
            boss: encounter.boss,
            bossCoreLight: visual.bossCoreLight,
            combat: foundation.COMBAT,
            form: foundation.form,
            clamp: encounter.clamp,
            telegraph: encounter.telegraph,
            sweepWind: encounter.sweepWind,
            preview: options.preview,
            wave: foundation.wave,
            charge: foundation.charge,
            impactColor,
            cue: foundation.cue,
            spawnShockwaveRing: visual.spawnShockwaveRing,
            showWarning: attacks.showWarning,
            hitCharge: attacks.hitCharge,
            twins: foundation.twins,
            spawnDebris: visual.spawnDebris,
            triggerShake: visual.triggerShake,
            livingUnits: attacks.livingUnits,
            planarDistance: encounter.planarDistance,
            hitUnit: attacks.hitUnit,
            hitBossArea: attacks.hitBossArea,
            spawnBossImpact: visual.spawnBossImpact,
            landVolley,
            showSweepWind: attacks.showSweepWind,
            hitSweptArms: attacks.hitSweptArms,
            beginBossPattern: attacks.beginBossPattern,
            nearestUnit: attacks.nearestUnit,
            spawnComicText: visual.spawnComicText,
            players: population.players,
            nextPattern: attacks.nextPattern,
            castCount: () => population.clock.castSequence,
            toward: encounter.toward,
        };
        attacks.updateBoss = (dt) =>
            encounter.boss.advance(runtime, dt, population.clock.simTimeMs);
    }
}

import * as THREE from '../vendor/three/three.module.js';

import { createArcherDamage } from './archer-damage.js';
import { createBossCasts } from './simulation/boss-casts.js';
import { stepRaidBoss } from './simulation/boss-runtime.js';
import { createVolleyVisuals } from './volley-visuals.js';
import { createBossContacts } from './simulation/raid-boss-contacts.js';
import { createBossSweepPresentation } from './raid-sweep-presentation.js';
import { createBossVolleyWarnings, createBossVolleyLanding } from './raid-volley-ports.js';

export function bindBossSweep({ attacks, encounter, foundation }) {
    Object.assign(
        attacks,
        createBossSweepPresentation({
            boss: encounter.boss,
            sweepWind: encounter.sweepWind,
            windVertices: encounter.windVertices,
            windGeometry: encounter.windGeometry,
            segments: encounter.WIND_SEGMENTS,
            sweepHalfAngleRad: foundation.COMBAT.sweepHalfAngleRad,
        }),
    );
}

import * as THREE from '../vendor/three/three.module.js';

export function bindBossCastAndDamage({
    attacks,
    combat,
    dungeon,
    encounter,
    foundation,
    options,
    outcome,
    population,
    visual,
}) {
    attacks.livingUnits = () =>
        population.units.filter((u) => u.hp > 0 && !population.isSoulEmerging(u));
    ({
        showWarning: attacks.showWarning,
        nextPattern: attacks.nextPattern,
        beginBossPattern: attacks.beginBossPattern,
    } = createBossCasts(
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
            nextCast: () => ++population.clock.castSequence,
        },
    ));
    ({ hitUnit: attacks.hitUnit, killArcher: attacks.killArcher } = createArcherDamage({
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
    }));
    Object.assign(
        attacks,
        createBossContacts({
            boss: encounter.boss,
            livingUnits: attacks.livingUnits,
            planarDistance: encounter.planarDistance,
            secondBoar: dungeon.secondBoar,
            hitUnit: attacks.hitUnit,
            wrapAngle: encounter.wrapAngle,
            sweptWindInterval: attacks.sweptWindInterval,
        }),
    );
}

export function bindBossActionClock({
    attacks,
    encounter,
    foundation,
    options,
    population,
    visual,
}) {
    const impactColor = {
        bear: 0xffbd35,
        boar: 0xff9c4e,
        toad: 0x43edd5,
        wyvern: 0x72dfff,
        twins: 0xffbd63,
        storm: 0xb9a2ff,
    }[foundation.form];
    if (visual.scene) {
        attacks.drawVolley = createBossVolleyWarnings({
            raid: encounter.raid,
            reducedMotion: visual.reducedMotion,
            preview: options.preview,
            referenceArt: visual.referenceArt,
            scene: visual.scene,
            drawShots: createVolleyVisuals(THREE, visual.scene, foundation.form),
        });
    }
    const landVolley = createBossVolleyLanding({
        raid: encounter.raid,
        hitBossArea: attacks.hitBossArea,
        spawnBossImpact: visual.spawnBossImpact,
        spawnDebris: visual.spawnDebris,
        triggerShake: visual.triggerShake,
        impactColor,
    });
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
    attacks.updateBoss = (dt) => stepRaidBoss(runtime, dt, population.clock.simTimeMs);
}

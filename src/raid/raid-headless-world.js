import * as THREE from '../vendor/three/three.module.js';
import { DungeonEncounter } from '../dungeon/simulation/encounter.js';
import { FieldLoot } from '../dungeon/loot.js';
import {
    primeSoloBoss,
    createRaidAuthorityState,
    createRaidTerminalState,
} from './simulation/raid-authority-state.js';
import { createRaidEncounterState } from './simulation/raid-encounter-state.js';
import { createRaidBossTargets } from './simulation/raid-boss-targets.js';
import { RaidLootConfirmation } from './raid-loot-confirmation.js';
import { createRaidArcherControls, setRaidArcherFlip } from './raid-archer-controls.js';
import { resetArcherAction } from './raid-archer-reset.js';
import { bindBossSweep, bindBossCastAndDamage, bindBossActionClock } from './raid-mount-attacks.js';
import { bindArcherTick, bindCheckpoint, bindRaidAuthorityTick } from './raid-mount-combat.js';
import {
    preparePopulation,
    prepareSoulEmergence,
    createLocalParticipant,
} from './raid-mount-population.js';
import { bindHitEffects, wireBossDamage } from './raid-mount-outcome.js';
import { createRaidProjectileAuthority } from './raid-projectile-authority.js';
import { prepareBowAttacks } from './raid-mount-weapons.js';
import { raidNetworkSimulationPorts } from './raid-mount-network-simulation.js';

const noop = () => {};
const group = () => new THREE.Group();

function createHeadlessVisual(emit) {
    return {
        referenceArt: false,
        actors: { destroy: noop, addEffect: noop, removeEffect: noop },
        effects: { makeWisp: () => ({ core: group(), halo: group() }), removeWisp: noop },
        screenEffects: {},
        bossCoreLight: group(),
        arrows: [],
        advanceEffects: noop,
        triggerShake: (amount) => emit('shake', [amount]),
        spawnDebris: (point, ...args) => emit('debris', [[point.x, point.y, point.z], ...args]),
        spawnShockwaveRing: (point, ...args) =>
            emit('shockwave', [[point.x, point.y, point.z], ...args]),
        spawnComicText: (point, message, color, size, variant) =>
            emit('comic', [[point.x, point.y, point.z], message, color, size, variant]),
        spawnBossImpact: (point, ...args) =>
            emit('boss-impact', [[point.x, point.y, point.z], ...args]),
        flashMesh(node, duration) {
            const identity = node?.userData?.workerVisual;
            if (identity) emit('flash', [...identity, duration]);
        },
    };
}

function assembleDungeon({ options, encounter, foundation, population, onLoot, emit }) {
    const { dungeonTier, launchSeed } = options;
    const dungeon = new DungeonEncounter(THREE, launchSeed);
    const fieldLoot = new FieldLoot(launchSeed, dungeonTier);
    function syncDungeonBoss() {
        encounter.boss.root.visible = !dungeon.active;
        if (encounter.twin) encounter.twin.root.visible = !dungeon.active;
    }
    return {
        dungeon,
        fieldLoot,
        syncDungeonBoss,
        stuckArrows: {
            clear: noop,
            attach(point, rotation, scatter, floor) {
                emit('stuck-arrow', [
                    [point.x, point.y, point.z],
                    [rotation.x, rotation.y, rotation.z],
                    scatter,
                    floor,
                ]);
            },
            advance: noop,
        },
        ...createRaidBossTargets({
            boss: encounter.boss,
            twins: foundation.twins,
            planarDistance: encounter.planarDistance,
        }),
        lootHistory: new RaidLootConfirmation({
            fieldLoot,
            readPlayerId: () => population.player.id,
            save: onLoot,
        }),
    };
}

function wireAuthority(context) {
    const { controls, dungeon, encounter, foundation, population, visual } = context;
    dungeon.syncDungeonBoss();
    preparePopulation(context);
    prepareSoulEmergence(context);
    createLocalParticipant(context);
    Object.assign(
        controls,
        createRaidArcherControls({
            readRaidStatus: () => encounter.raid.status,
            isSoulEmerging: population.isSoulEmerging,
            readPlayer: () => population.player,
            cue: foundation.cue,
            triggerShake: visual.triggerShake,
            spawnDebris: visual.spawnDebris,
        }),
    );
    bindHitEffects(context);
    wireBossDamage(context);
    prepareBowAttacks(context);
    bindBossSweep(context);
    bindBossCastAndDamage(context);
    bindBossActionClock(context);
    bindArcherTick(context);
    bindCheckpoint(context);
    bindRaidAuthorityTick(context);
}

function createHeadlessEncounter({ dungeonTier, launchSeed, form, twins, emit }) {
    const encounter = Object.assign(
        createRaidEncounterState(THREE, { dungeonTier, launchSeed, form }),
        {
            telegraph: group(),
            sweepWind: group(),
            twin: twins ? { root: group() } : null,
            creature: form !== 'storm' ? {} : null,
            deathFx: {
                fall: (unit, direction) =>
                    emit('fall', [
                        unit.id,
                        [direction.x, direction.y, direction.z],
                        unit.deathTick,
                    ]),
                rescue: (unit, tick) => emit('rescue', [unit.id, tick, unit.deathTick]),
            },
            WIND_SEGMENTS: 0,
        },
    );
    if (twins) encounter.boss.root.position.z = -10;
    encounter.chestMain.userData.workerVisual = ['boss', 0, 'chestMain'];
    encounter.boss.coreMesh.userData.workerVisual = ['boss', 0, 'coreMesh'];
    return encounter;
}

export function createRaidHeadlessWorld(
    init,
    { onFx = noop, onLoot = noop, playback = false } = {},
) {
    const solo = playback && init.mode === 'solo';
    const options = {
        ...init,
        onlineConfig: !solo,
        preview: false,
        activeRun: { freshLoot: init.freshLoot },
    };
    const { dungeonTier, launchSeed } = options;
    const foundation = createRaidAuthorityState({ dungeonTier, launchSeed });
    const { form, twins } = foundation;
    const combat = {
        resetRaidEffects: noop,
        updatePresentation: noop,
        advanceTerminalPresentation: noop,
    };
    if (playback) combat.replayProfile = (event) => event.profile;
    const population = {};
    const attacks = { resetArcherAction };
    const controls = { setFlip: setRaidArcherFlip, updateRaidHud: noop };
    let suppress = false;
    function emit(kind, data) {
        if (!suppress && !foundation.restoring && !foundation.replayingRaid) onFx(kind, data);
    }
    foundation.cue = (event) => emit('audio', [event]);
    const visual = createHeadlessVisual(emit);
    const encounter = createHeadlessEncounter({ dungeonTier, launchSeed, form, twins, emit });
    const dungeon = assembleDungeon({ options, encounter, foundation, population, onLoot, emit });
    const { raid, clamp, planarDistance } = encounter;
    const outcome = {
        finishRaid: createRaidTerminalState({
            raid,
            online: !solo,
            onOfflineFinish: noop,
            readAuthorityTick: () => foundation.authorityTick,
            onFinished() {
                encounter.telegraph.visible = encounter.sweepWind.visible = false;
            },
        }),
    };
    const weapons = createRaidProjectileAuthority({ clamp, planarDistance, arrows: visual.arrows });
    const context = {
        attacks,
        combat,
        controls,
        dungeon,
        encounter,
        foundation,
        options,
        outcome,
        population,
        visual,
        weapons,
    };
    wireAuthority(context);
    if (solo) primeSoloBoss(encounter.boss);
    return ports(context, (muted) => {
        suppress = muted;
    });
}

function ports(context, mute) {
    const {
        foundation,
        population,
        visual,
        controls,
        weapons,
        attacks,
        encounter,
        dungeon,
        combat,
    } = context;
    const simulation = raidNetworkSimulationPorts(context);
    return {
        rng: foundation.campaignRng,
        clock: population.clock,
        units: population.units,
        arrows: visual.arrows,
        wisps: population.soulWisps,
        players: population.players,
        readLocal: () => population.player,
        canStartDash: controls.canStartDash,
        findBowTarget: weapons.findBowTarget,
        currentSoulHazard: population.currentSoulHazard,
        readProjectedSweep: attacks.readProjectedSweep,
        isSoulEmerging: population.isSoulEmerging,
        encounter,
        dungeon,
        bindConnection(online) {
            foundation.online = online;
        },
        welcome: population.writeLocalId,
        prime(message) {
            mute(true);
            try {
                simulation.prime(message);
            } finally {
                mute(false);
            }
        },
        restore: simulation.restore.bind(simulation),
        tick: simulation.tick.bind(simulation),
        soloTick: combat.advanceRaidTick,
        checkpoint: combat.makeCheckpoint,
        publishLoot: dungeon.lootHistory.publishLoot.bind(dungeon.lootHistory),
    };
}

import { BossStageVisibility } from './boss-stage-visibility.js';
import * as THREE from '../vendor/three/three.module.js';
import { DungeonEncounter } from '../dungeon/simulation/encounter.js';
import { FieldLoot } from '../dungeon/loot.js';
import { RaidAuthorityState } from './simulation/raid-authority-state.js';
import { RaidEncounter } from './simulation/raid-encounter-state.js';
import { RaidBossTargets } from './simulation/raid-boss-targets.js';
import { RaidLootConfirmation } from './raid-loot-confirmation.js';
import { RaidArcherControls } from './raid-archer-controls.js';
import { RaidAttackMount } from './raid-mount-attacks.js';
import { RaidCombatMount } from './raid-mount-combat.js';
import { MountedRaidPopulation } from './raid-mount-population.js';
import { RaidOutcomeMount } from './raid-mount-outcome.js';
import { RaidProjectileAuthority } from './raid-projectile-authority.js';
import { RaidWeaponMount } from './raid-mount-weapons.js';
import { RaidNetworkSimulation } from './raid-network-simulation.js';

const noop = () => {};

export class RaidHeadlessWorld {
    static #group() {
        return new THREE.Group();
    }
    #suppress = false;
    #onFx;
    #foundation;
    #simulation;
    #emit = (kind, data) => {
        if (!this.#suppress && !this.#foundation.restoring && !this.#foundation.replayingRaid)
            this.#onFx(kind, data);
    };
    #createHeadlessVisual(emit) {
        return {
            referenceArt: false,
            actors: { destroy: noop, addEffect: noop, removeEffect: noop },
            effects: {
                makeWisp: () => ({
                    core: RaidHeadlessWorld.#group(),
                    halo: RaidHeadlessWorld.#group(),
                }),
                removeWisp: noop,
            },
            screenEffects: {},
            bossCoreLight: RaidHeadlessWorld.#group(),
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

    #assembleDungeon({ options, encounter, foundation, population, onLoot, emit }) {
        const { dungeonTier, launchSeed } = options;
        const dungeon = new DungeonEncounter(THREE, launchSeed);
        const fieldLoot = new FieldLoot(launchSeed, dungeonTier);
        const syncDungeonBoss = new BossStageVisibility(dungeon, encounter.boss, encounter.twin)
            .sync;
        const targets = new RaidBossTargets({
            boss: encounter.boss,
            twins: foundation.twins,
            planarDistance: encounter.planarDistance,
        });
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
            secondBoar: targets.secondBoar.bind(targets),
            nearestBody: targets.nearestBody.bind(targets),
            lootHistory: new RaidLootConfirmation({
                fieldLoot,
                readPlayerId: () => population.player.id,
                save: onLoot,
            }),
        };
    }

    #wireAuthority(context) {
        const { controls, dungeon, encounter, foundation, population, visual } = context;
        dungeon.syncDungeonBoss();
        context.population.preparePopulation(context);
        context.population.prepareSoulEmergence(context);
        context.population.createLocalParticipant(context);
        controls.archers = new RaidArcherControls({
            readRaidStatus: () => encounter.raid.status,
            isSoulEmerging: population.isSoulEmerging,
            readPlayer: () => population.player,
            cue: foundation.cue,
            triggerShake: visual.triggerShake,
            spawnDebris: visual.spawnDebris,
        });
        context.outcome.bindHitEffects(context);
        context.outcome.wireBossDamage(context);
        context.weapons.prepareBowAttacks(context);
        context.attacks.bindBossSweep(context);
        context.attacks.bindBossCastAndDamage(context);
        context.attacks.bindBossActionClock(context);
        context.combat.bindArcherTick(context);
        context.combat.bindCheckpoint(context);
        context.combat.bindRaidAuthorityTick(context);
    }

    #createHeadlessEncounter({ dungeonTier, launchSeed, form, twins, emit }) {
        const encounter = Object.assign(
            new RaidEncounter(THREE, { dungeonTier, launchSeed, form }),
            {
                telegraph: RaidHeadlessWorld.#group(),
                sweepWind: RaidHeadlessWorld.#group(),
                twin: twins ? { root: RaidHeadlessWorld.#group() } : null,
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

    constructor(init, { onFx = noop, onLoot = noop, playback = false } = {}) {
        const solo = playback && init.mode === 'solo';
        const options = {
            ...init,
            onlineConfig: !solo,
            preview: false,
            activeRun: { freshLoot: init.freshLoot },
        };
        const { dungeonTier, launchSeed } = options;
        const foundation = new RaidAuthorityState({ dungeonTier, launchSeed });
        const { form, twins } = foundation;
        const combat = Object.assign(new RaidCombatMount(), {
            resetRaidEffects: noop,
            updatePresentation: noop,
            advanceTerminalPresentation: noop,
        });
        if (playback) combat.replayProfile = (event) => event.profile;
        const population = new MountedRaidPopulation();
        const attacks = new RaidAttackMount();
        const controls = { setFlip: (unit, angle) => unit.setFlip(angle), updateRaidHud: noop };
        this.#onFx = onFx;
        this.#foundation = foundation;
        const emit = this.#emit;
        foundation.cue = (event) => emit('audio', [event]);
        const visual = this.#createHeadlessVisual(emit);
        const encounter = this.#createHeadlessEncounter({
            dungeonTier,
            launchSeed,
            form,
            twins,
            emit,
        });
        const dungeon = this.#assembleDungeon({
            options,
            encounter,
            foundation,
            population,
            onLoot,
            emit,
        });
        const { raid, clamp, planarDistance } = encounter;
        const outcome = Object.assign(new RaidOutcomeMount(), {
            finishRaid: raid.completion({
                online: !solo,
                onOfflineFinish: noop,
                readAuthorityTick: () => foundation.authorityTick,
                onFinished() {
                    encounter.telegraph.visible = encounter.sweepWind.visible = false;
                },
            }),
        });
        const weapons = Object.assign(new RaidWeaponMount(), {
            projectiles: new RaidProjectileAuthority({
                clamp,
                planarDistance,
                arrows: visual.arrows,
            }),
        });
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
        this.#wireAuthority(context);
        if (solo) encounter.boss.primeSolo();
        this.#attach(context);
    }
    #attach(context) {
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
        this.#simulation = RaidNetworkSimulation.fromMounted(context);
        Object.assign(this, {
            rng: foundation.campaignRng,
            clock: population.clock,
            units: population.units,
            arrows: visual.arrows,
            wisps: population.soulWisps,
            players: population.players,
            readLocal: () => population.player,
            canStartDash: controls.archers.canStartDash.bind(controls.archers),
            findBowTarget: weapons.findBowTarget,
            currentSoulHazard: population.currentSoulHazard,
            readProjectedSweep: attacks.readProjectedSweep,
            isSoulEmerging: population.isSoulEmerging,
            encounter,
            dungeon,
            welcome: population.writeLocalId,
            restore: this.#simulation.restore.bind(this.#simulation),
            tick: this.#simulation.tick.bind(this.#simulation),
            soloTick: combat.advanceRaidTick,
            checkpoint: combat.makeCheckpoint,
            publishLoot: dungeon.lootHistory.publishLoot.bind(dungeon.lootHistory),
        });
    }
    bindConnection(online) {
        this.#foundation.bindConnection(online);
    }
    prime(message) {
        this.#suppress = true;
        try {
            this.#simulation.prime(message);
        } finally {
            this.#suppress = false;
        }
    }
}

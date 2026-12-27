import { RaidUsage } from './raid-usage.js';
import { RaidFoundation } from './raid-mount-foundation.js';
import { RaidVisualMount } from './raid-mount-visual.js';
import { RaidEncounterMount } from './raid-mount-encounter.js';
import { RaidDungeonMount } from './raid-mount-dungeon.js';
import { RaidOutcomeMount } from './raid-mount-outcome.js';
import { MountedRaidPopulation } from './raid-mount-population.js';
import { RaidMarkers } from './raid-mount-markers.js';
import { RaidWeaponMount } from './raid-mount-weapons.js';
import { RaidControlsMount } from './raid-mount-controls.js';
import { RaidAttackMount } from './raid-mount-attacks.js';
import { RaidCombatMount } from './raid-mount-combat.js';
import { RaidPresentationMount } from './raid-mount-presentation.js';
import { RaidOnlineStart } from './raid-mount-network.js';
import { RaidLaunchInputs } from './raid-mount-launch.js';
import { RaidLaunch } from './raid-launch.js';
import * as THREE from 'three';
import { createSimulationHost, workerUrl, runtimeModuleUrl } from './raid-worker-urls.js';
import { ProjectedRaidSession } from './start-projected-raid.js';

// Each mount creates an isolated state graph; domain ports are not shared between raids.
export class MountedRaid {
    constructor(options) {
        const { dungeonExpedition = false } = options;
        Object.assign(this, {
            options: { ...options, dungeonExpedition },
            visual: new RaidVisualMount(),
            encounter: new RaidEncounterMount(),
            dungeon: new RaidDungeonMount(),
            outcome: new RaidOutcomeMount(),
            population: new MountedRaidPopulation(),
            weapons: new RaidWeaponMount(),
            controls: new RaidControlsMount(),
            attacks: new RaidAttackMount(),
            combat: new RaidCombatMount(),
            presentation: new RaidPresentationMount(),
        });
    }

    async #setupRaidScene() {
        const { foundation, options, visual, encounter, attacks, presentation, population } = this;
        visual.prepareRaidVisuals({ foundation, options, visual });
        visual.prepareRaidFeedback({ encounter, foundation, presentation, visual });
        encounter.prepareBossState({ encounter, foundation, options, visual });
        encounter.prepareBossWarnings({ encounter, options, population, visual });
        attacks.bindBossSweep({ attacks, encounter, foundation });
        await encounter.loadBossCreature({ encounter, foundation, visual });
    }

    #setupRaidRoster() {
        const {
            foundation,
            options,
            visual,
            encounter,
            dungeon,
            attacks,
            population,
            combat,
            controls,
            outcome,
        } = this;
        dungeon.prepareDungeon({ dungeon, encounter, foundation, options, population, visual });
        dungeon.bindDungeonRender({ attacks, dungeon, encounter, foundation, visual });
        outcome.bindRaidOutcome({
            controls,
            dungeon,
            encounter,
            foundation,
            options,
            outcome,
            population,
            visual,
        });
        population.preparePopulation({
            attacks,
            combat,
            encounter,
            foundation,
            options,
            population,
            visual,
        });
        population.prepareSoulEmergence({ controls, dungeon, encounter, foundation, population });
        population.createLocalParticipant({ options, population });
        return new RaidMarkers({
            scene: visual.scene,
            deathFx: encounter.deathFx,
            showPointer: !options.preview && !visual.referenceArt,
            readPlayer: () => population.player,
            readRaidStatus: () => encounter.raid.status,
            readSimTimeMs: () => population.clock.simTimeMs,
        });
    }

    #setupRaidPlayerControls() {
        const {
            weapons,
            controls,
            visual,
            encounter,
            dungeon,
            foundation,
            options,
            outcome,
            population,
        } = this;
        weapons.prepareArrowPool({ weapons, visual, encounter });
        weapons.prepareBowAttacks({
            dungeon,
            encounter,
            foundation,
            options,
            outcome,
            population,
            visual,
            weapons,
        });
        controls.bindRaidInputAndHud({
            controls,
            dungeon,
            encounter,
            foundation,
            options,
            outcome,
            population,
            visual,
            weapons,
        });
    }

    #setupRaidCombat() {
        const {
            foundation,
            options,
            visual,
            encounter,
            dungeon,
            attacks,
            population,
            combat,
            controls,
            weapons,
            outcome,
            markers,
        } = this;
        this.#setupRaidPlayerControls();
        attacks.bindBossCastAndDamage({
            attacks,
            combat,
            dungeon,
            encounter,
            foundation,
            options,
            outcome,
            population,
            visual,
        });
        attacks.bindBossActionClock({
            attacks,
            encounter,
            foundation,
            options,
            population,
            visual,
        });
        combat.bindArcherTick({
            attacks,
            combat,
            controls,
            dungeon,
            encounter,
            foundation,
            options,
            population,
            visual,
            weapons,
        });
        combat.bindCheckpoint({
            attacks,
            combat,
            controls,
            dungeon,
            encounter,
            foundation,
            outcome,
            population,
            visual,
            weapons,
        });
        combat.bindRaidCombatTick({
            attacks,
            combat,
            controls,
            dungeon,
            encounter,
            foundation,
            markers,
            options,
            outcome,
            population,
            visual,
            weapons,
        });
    }

    async #startRaidPresentation() {
        const {
            options,
            foundation,
            visual,
            encounter,
            dungeon,
            outcome,
            population,
            markers,
            controls,
            weapons,
            attacks,
            combat,
            presentation,
        } = this;
        presentation.prepareFrameResources({ population, presentation, visual });
        presentation.bindWorldPresenter({
            attacks,
            combat,
            controls,
            dungeon,
            encounter,
            foundation,
            markers,
            options,
            population,
            presentation,
            visual,
        });
        presentation.createLocalRaidLoop({
            presentation,
            visual,
            weapons,
            encounter,
            population,
            options,
            dungeon,
            combat,
            controls,
            foundation,
        });
        const onlineStart = new RaidOnlineStart({
            dungeon,
            controls,
            combat,
            visual,
            markers,
            encounter,
            population,
            presentation,
            options,
            foundation,
            outcome,
        });
        await RaidLaunch.startRaidView(
            THREE,
            RaidLaunchInputs.from(
                {
                    attacks,
                    combat,
                    controls,
                    dungeon,
                    encounter,
                    foundation,
                    markers,
                    options,
                    population,
                    presentation,
                    visual,
                },
                onlineStart.start.bind(onlineStart),
            ),
        );
    }

    async start() {
        this.foundation = new RaidFoundation(this.options);
        await this.#setupRaidScene();
        this.markers = this.#setupRaidRoster();
        this.#setupRaidCombat();
        await this.#startRaidPresentation();
    }
}

// Dynamic client entry point: the projected and in-process mounts have separate owners.
export async function mountRaid(options) {
    if (options.activeRun && !options.preview && !options.rehearsal) {
        const query = new URLSearchParams(location.search);
        const usage = RaidUsage.open(location, query);
        // SDK의 pagehide 전송 전에 끊긴 경기 상태를 같은 배치에 기록한다.
        window.addEventListener(
            'pagehide',
            (event) => {
                if (!event.persisted) usage?.interrupt();
            },
            { capture: true },
        );
        options = { ...options, usage };
    }
    if (options.onlineConfig && options.activeRun && !options.preview)
        return new ProjectedRaidSession(options, createSimulationHost, {
            workerUrl,
            runtimeModuleUrl,
        }).start();
    return new MountedRaid(options).start();
}

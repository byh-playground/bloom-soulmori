import {
    bindFoundationPorts,
    prepareRaidRules,
    bindRaidSettings,
} from './raid-mount-foundation.js';
import { prepareRaidVisuals, prepareRaidFeedback } from './raid-mount-visual.js';
import { prepareBossState, prepareBossWarnings, loadBossCreature } from './raid-mount-encounter.js';
import { bindDungeonPorts, prepareDungeon, bindDungeonRender } from './raid-mount-dungeon.js';
import { bindOutcomePorts, bindRaidOutcome } from './raid-mount-outcome.js';
import {
    bindPopulationPorts,
    preparePopulation,
    prepareSoulEmergence,
    createLocalParticipant,
} from './raid-mount-population.js';
import { createRaidMarkers } from './raid-mount-markers.js';
import { bindWeaponsPorts, prepareArrowPool, prepareBowAttacks } from './raid-mount-weapons.js';
import { bindControlsPorts, bindRaidInputAndHud } from './raid-mount-controls.js';
import {
    bindAttacksPorts,
    bindBossCastAndDamage,
    bindBossActionClock,
} from './raid-mount-attacks.js';
import {
    bindCombatPorts,
    bindArcherTick,
    bindCheckpoint,
    bindRaidCombatTick,
} from './raid-mount-combat.js';
import {
    bindPresentationPorts,
    prepareFrameResources,
    bindWorldPresenter,
    createLocalRaidLoop,
} from './raid-mount-presentation.js';
import { createOnlineRaidStart } from './raid-mount-network.js';
import { raidLaunchInputs } from './raid-mount-launch.js';
import { startRaidView } from './raid-launch.js';
import * as THREE from 'three';

// Each mount creates an isolated state graph; domain ports are not shared between raids.
function createMountState(options) {
    const { dungeonExpedition = false } = options;
    return {
        options: { ...options, dungeonExpedition },
        foundation: {},
        visual: {},
        encounter: {},
        dungeon: {},
        outcome: {},
        population: {},
        weapons: {},
        controls: {},
        attacks: {},
        combat: {},
        presentation: {},
    };
}

export async function mountRaid(options) {
    const mountState = createMountState(options);
    // Install deferred operations before any domain registers event handlers.
    bindFoundationPorts(mountState);
    bindDungeonPorts(mountState);
    bindOutcomePorts(mountState);
    bindPopulationPorts(mountState);
    bindWeaponsPorts(mountState);
    bindControlsPorts(mountState);
    bindAttacksPorts(mountState);
    bindCombatPorts(mountState);
    bindPresentationPorts(mountState);
    // Prepare each domain before exposing the live scene or starting a tick loop.
    prepareRaidRules(mountState);
    bindRaidSettings(mountState);
    prepareRaidVisuals(mountState);
    prepareRaidFeedback(mountState);
    prepareBossState(mountState);
    prepareBossWarnings(mountState);
    await loadBossCreature(mountState);
    prepareDungeon(mountState);
    bindDungeonRender(mountState);
    bindRaidOutcome(mountState);
    preparePopulation(mountState);
    prepareSoulEmergence(mountState);
    createLocalParticipant(mountState);
    mountState.markers = createRaidMarkers({
        scene: mountState.visual.scene,
        showPointer: !mountState.options.preview && !mountState.visual.referenceArt,
        readPlayer: () => mountState.population.player,
        readRaidStatus: () => mountState.encounter.raid.status,
        readSimTimeMs: () => mountState.population.clock.simTimeMs,
    });
    prepareArrowPool(mountState);
    prepareBowAttacks(mountState);
    bindRaidInputAndHud(mountState);
    bindBossCastAndDamage(mountState);
    bindBossActionClock(mountState);
    bindArcherTick(mountState);
    bindCheckpoint(mountState);
    bindRaidCombatTick(mountState);
    prepareFrameResources(mountState);
    bindWorldPresenter(mountState);
    createLocalRaidLoop(mountState);
    await startRaidView(THREE, raidLaunchInputs(mountState, createOnlineRaidStart(mountState)));
}

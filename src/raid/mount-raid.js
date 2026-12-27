import { RaidPopulation } from './raid-population-ports.js';
import { openRaidUsage } from './raid-usage.js';
import { prepareRaidFoundation } from './raid-mount-foundation.js';
import { prepareRaidVisuals, prepareRaidFeedback } from './raid-mount-visual.js';
import { prepareBossState, prepareBossWarnings, loadBossCreature } from './raid-mount-encounter.js';
import { prepareDungeon, bindDungeonRender } from './raid-mount-dungeon.js';
import { bindRaidOutcome } from './raid-mount-outcome.js';
import {
    preparePopulation,
    prepareSoulEmergence,
    createLocalParticipant,
} from './raid-mount-population.js';
import { createRaidMarkers } from './raid-mount-markers.js';
import { prepareArrowPool, prepareBowAttacks } from './raid-mount-weapons.js';
import { bindRaidInputAndHud } from './raid-mount-controls.js';
import { bindBossSweep, bindBossCastAndDamage, bindBossActionClock } from './raid-mount-attacks.js';
import { bindArcherTick, bindCheckpoint, bindRaidCombatTick } from './raid-mount-combat.js';
import {
    prepareFrameResources,
    bindWorldPresenter,
    createLocalRaidLoop,
} from './raid-mount-presentation.js';
import { createOnlineRaidStart } from './raid-mount-network.js';
import { raidLaunchInputs } from './raid-mount-launch.js';
import { startRaidView } from './raid-launch.js';
import * as THREE from 'three';
import { createSimulationHost, workerUrl, runtimeModuleUrl } from './raid-worker-urls.js';
import { startProjectedRaid } from './start-projected-raid.js';

// Each mount creates an isolated state graph; domain ports are not shared between raids.
function createRaidOwners(options) {
    const { dungeonExpedition = false } = options;
    return {
        options: { ...options, dungeonExpedition },
        visual: {},
        encounter: {},
        dungeon: {},
        outcome: {},
        population: new RaidPopulation(),
        weapons: {},
        controls: { setFlip: (unit, angle) => unit.setFlip(angle) },
        attacks: { resetArcherAction: (unit) => unit.resetAction() },
        combat: {},
        presentation: {},
    };
}

async function setupRaidScene({
    foundation,
    options,
    visual,
    encounter,
    attacks,
    presentation,
    population,
}) {
    prepareRaidVisuals({ foundation, options, visual });
    prepareRaidFeedback({ encounter, foundation, presentation, visual });
    prepareBossState({ encounter, foundation, options, visual });
    prepareBossWarnings({ encounter, options, population, visual });
    bindBossSweep({ attacks, encounter, foundation });
    await loadBossCreature({ encounter, foundation, visual });
}

function setupRaidRoster({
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
}) {
    prepareDungeon({ dungeon, encounter, foundation, options, population, visual });
    bindDungeonRender({ attacks, dungeon, encounter, foundation, visual });
    bindRaidOutcome({
        controls,
        dungeon,
        encounter,
        foundation,
        options,
        outcome,
        population,
        visual,
    });
    preparePopulation({ attacks, combat, encounter, foundation, options, population, visual });
    prepareSoulEmergence({ controls, dungeon, encounter, foundation, population });
    createLocalParticipant({ options, population });
    return createRaidMarkers({
        scene: visual.scene,
        deathFx: encounter.deathFx,
        showPointer: !options.preview && !visual.referenceArt,
        readPlayer: () => population.player,
        readRaidStatus: () => encounter.raid.status,
        readSimTimeMs: () => population.clock.simTimeMs,
    });
}

function setupRaidPlayerControls({
    weapons,
    controls,
    visual,
    encounter,
    dungeon,
    foundation,
    options,
    outcome,
    population,
}) {
    prepareArrowPool({ weapons, visual, encounter });
    prepareBowAttacks({
        dungeon,
        encounter,
        foundation,
        options,
        outcome,
        population,
        visual,
        weapons,
    });
    bindRaidInputAndHud({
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

function setupRaidCombat({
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
}) {
    setupRaidPlayerControls({
        weapons,
        controls,
        visual,
        encounter,
        dungeon,
        foundation,
        options,
        outcome,
        population,
    });
    bindBossCastAndDamage({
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
    bindBossActionClock({ attacks, encounter, foundation, options, population, visual });
    bindArcherTick({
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
    bindCheckpoint({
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
    bindRaidCombatTick({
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

async function startRaidPresentation({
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
}) {
    prepareFrameResources({ population, presentation, visual });
    bindWorldPresenter({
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
    createLocalRaidLoop({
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
    const startOnline = createOnlineRaidStart({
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
    await startRaidView(
        THREE,
        raidLaunchInputs(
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
            startOnline,
        ),
    );
}

export async function mountRaid(options) {
    if (options.activeRun && !options.preview && !options.rehearsal) {
        const query = new URLSearchParams(location.search);
        const usage = openRaidUsage(location, query);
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
        return startProjectedRaid(options, createSimulationHost, { workerUrl, runtimeModuleUrl });
    const owners = createRaidOwners(options);
    const foundation = prepareRaidFoundation(owners.options);
    const ready = { ...owners, foundation };
    await setupRaidScene(ready);
    const markers = setupRaidRoster(ready);
    const mounted = { ...ready, markers };
    setupRaidCombat(mounted);
    await startRaidPresentation(mounted);
}

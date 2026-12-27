import { createRaidHudBridge } from '../ui/raid-hud-bridge.js';
import { mountRaidControls } from './raid-controls.js';
import { ResonanceRules } from './simulation/resonance.js';
import { RaidArcherControls } from './raid-archer-controls.js';

function wireArcherControlPorts({ controls, encounter, population, foundation, visual }) {
    controls.archers = new RaidArcherControls({
        readRaidStatus: () => encounter.raid.status,
        isSoulEmerging: population.isSoulEmerging,
        readPlayer: () => population.player,
        cue: foundation.cue,
        triggerShake: visual.triggerShake,
        spawnDebris: visual.spawnDebris,
    });
}

export function bindRaidInputAndHud({
    controls,
    dungeon,
    encounter,
    foundation,
    options,
    outcome,
    population,
    visual,
    weapons,
}) {
    controls.view = visual.renderer.domElement;
    controls.onActionModeChange = () => {};
    ({
        commands: controls.commands,
        resizeView: controls.resizeView,
        resetInputs: controls.resetInputs,
    } = mountRaidControls(
        {
            view: controls.view,
            camera: visual.camera,
            renderer: visual.renderer,
            referenceArt: visual.referenceArt,
            artView: visual.artView,
            settings: foundation.settings,
            settingsToggle: foundation.settingsToggle,
            destroyEmotes: population.destroyEmotes,
            preview: options.preview,
            onlineConfig: options.onlineConfig,
            onlineReady: () => foundation.onlineReady,
            active: () =>
                !options.preview &&
                population.player.participant.phase !== 'eliminated' &&
                (options.onlineConfig
                    ? foundation.onlineReady && !outcome.settlement.result
                    : encounter.raid.status === 'playing'),
            canResonate: () =>
                ResonanceRules.canUseResonance(population.player) &&
                (!dungeon.dungeon?.active || Boolean(weapons.findBowTarget(population.player))),
            onMovementChange: () => controls.onActionModeChange(),
            sendOnline: (payload) => foundation.online?.submit(payload) === true,
            playing: () => encounter.raid.status === 'playing',
        },
        visual.zoomLevel,
    ));
    controls.neutralInput = controls.commands.neutralInput;
    controls.sampleInput = controls.commands.sampleInput.bind(controls.commands);
    wireArcherControlPorts({ controls, encounter, population, foundation, visual });
    wireRaidHudView({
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
function wireRaidHudView({
    controls,
    dungeon,
    encounter,
    foundation,
    options,
    outcome,
    population,
    visual,
    weapons,
}) {
    ({ updateRaidHud: controls.updateRaidHud, spectatorTarget: controls.spectatorTarget } =
        createRaidHudBridge({
            players: population.players,
            readPlayer: () => population.player,
            firstRaid: options.firstRaid,
            boss: encounter.boss,
            combat: foundation.COMBAT,
            dungeonTier: options.dungeonTier,
            equippedWeapon: encounter.equippedWeapon,
            onlineConfig: options.onlineConfig,
            rehearsal: options.rehearsal,
            roomNotice: dungeon.roomNotice,
            dungeon: dungeon.dungeon,
            raid: encounter.raid,
            fieldLoot: dungeon.fieldLoot,
            commands: controls.commands,
            resetInputs: controls.resetInputs,
            view: controls.view,
            onlineReady: () => foundation.onlineReady,
            readTick: () => population.clock.simTick,
            settlement: outcome.settlement,
            units: population.units,
            isSoulEmerging: population.isSoulEmerging,
            currentSoulHazard: population.currentSoulHazard,
            planarDistance: encounter.planarDistance,
            canStartDash: controls.archers.canStartDash.bind(controls.archers),
            findBowTarget: weapons.findBowTarget,
            soulWisps: population.soulWisps,
            shouldDraw: () =>
                !options.preview &&
                !visual.referenceArt &&
                !foundation.replayingRaid &&
                foundation.authorityTick === null,
        }));
    controls.onActionModeChange = controls.updateRaidHud;
}

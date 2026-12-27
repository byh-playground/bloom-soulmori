import { RaidHudBridge } from '../ui/raid-hud-bridge.js';
import { RaidBrowserControls } from './raid-controls.js';
import { ResonanceRules } from './simulation/resonance.js';
import { RaidArcherControls } from './raid-archer-controls.js';

export class RaidControlsMount {
    setFlip = (unit, angle) => unit.setFlip(angle);
    wireArcherControlPorts({ encounter, population, foundation, visual }) {
        const controls = this;

        controls.archers = new RaidArcherControls({
            readRaidStatus: () => encounter.raid.status,
            isSoulEmerging: population.isSoulEmerging,
            readPlayer: () => population.player,
            cue: foundation.cue,
            triggerShake: visual.triggerShake,
            spawnDebris: visual.spawnDebris,
        });
    }
    bindRaidInputAndHud({
        dungeon,
        encounter,
        foundation,
        options,
        outcome,
        population,
        visual,
        weapons,
    }) {
        const controls = this;

        controls.view = visual.renderer.domElement;
        controls.onActionModeChange = () => {};
        ({
            commands: controls.commands,
            resizeView: controls.resizeView,
            resetInputs: controls.resetInputs,
        } = new RaidBrowserControls(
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
        this.wireArcherControlPorts({ controls, encounter, population, foundation, visual });
        this.wireRaidHudView({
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
    wireRaidHudView({
        dungeon,
        encounter,
        foundation,
        options,
        outcome,
        population,
        visual,
        weapons,
    }) {
        const controls = this;

        const hud = new RaidHudBridge({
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
        });
        controls.updateRaidHud = hud.updateRaidHud.bind(hud);
        controls.spectatorTarget = hud.spectatorTarget.bind(hud);
        controls.onActionModeChange = controls.updateRaidHud;
    }
}

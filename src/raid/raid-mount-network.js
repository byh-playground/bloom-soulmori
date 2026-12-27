import { raidNetworkSimulationPorts } from './raid-mount-network-simulation.js';
import { RaidAdmission } from './raid-online-lobby.js';
import { RaidOnlineView } from './raid-online-view.js';
import { OnlineRaidRuntime } from './raid-online-runtime.js';

export class RaidOnlineStart {
    static admission({
        options,
        foundation,
        controls,
        population,
        dungeon,
        outcome,
        encounter,
        combat,
        visual,
    }) {
        const readEmotes = () => foundation.emoteLifecycle?.current;
        return new RaidAdmission({
            healthUrl: options.onlineConfig.healthUrl,
            activeRun: options.activeRun,
            tier: options.dungeonTier,
            guest: options.onlineConfig.guest,
            identity: {
                readLocalId: () => population.localPlayerId,
                writeLocalId: population.writeLocalId,
                readEmotes,
                destroyEmotes: population.destroyEmotes,
            },
            view: {
                writeOnlineReady: (ready) => {
                    foundation.markReady(ready);
                },
                updateRaidHud: controls.updateRaidHud,
                resetInputs: controls.resetInputs,
                enableEmotes: population.enableEmotes,
                loading: foundation.loading,
                hideSettings: () => foundation.settings.hidePopover(),
                readEmotes,
                leaveRaid: () => options.routeTo('/', true),
                abandonDisconnectedRaid: options.abandonDisconnectedRaid,
                focusView: () => controls.view.focus({ preventScroll: true }),
                renderer: visual.renderer,
            },
            makeCheckpoint: combat.makeCheckpoint,
            onConfirmedBoundary(boundary) {
                dungeon.lootHistory.publishLoot(boundary);
                outcome.settlement.observe(encounter.raid, boundary, outcome.settlementFacts);
            },
        });
    }

    static view({
        dungeon,
        controls,
        combat,
        visual,
        markers,
        encounter,
        population,
        presentation,
    }) {
        return new RaidOnlineView({
            actors: visual.actors,
            camera: visual.camera,
            playerRing: markers.playerRing,
            boss: encounter.boss,
            chestMain: encounter.chestMain,
            flashing: visual.flashing,
            readPlayer: () => population.player,
            writeFlash: (strength) => {
                presentation.correctedFlash = strength;
            },
            saveRetiredSoul: population.archers.saveRetiredSoul.bind(population.archers),
            readRoomKey: () => dungeon.dungeon?.roomKey ?? null,
            releaseRetiredSouls: population.archers.releaseRetiredSouls.bind(population.archers),
            resetRaidEffects: combat.resetRaidEffects,
            updatePresentation: combat.updatePresentation,
            updateRaidHud: controls.updateRaidHud,
            labels: markers.labels,
            players: population.players,
            readPlayerId: () => population.localPlayerId,
            readSoulOwners: () => markers.soulOwners.owners,
            makeCheckpoint: combat.makeCheckpoint,
            finaleClock: encounter.finaleClock,
            advanceEffects: visual.advanceEffects,
            renderRaid: presentation.renderRaid,
            renderActorFrame: presentation.renderActorFrame,
            debug: presentation.debug,
            qaGraphics: visual.paramsArt.get('qaGraphics') === '1',
        });
    }

    // Composition only. Defer reads until the game really starts, never the preview path.
    #ports;
    constructor(ports) {
        this.#ports = ports;
    }
    start() {
        const {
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
        } = this.#ports;
        return new OnlineRaidRuntime({
            presentation: RaidOnlineStart.view({
                dungeon,
                controls,
                combat,
                visual,
                markers,
                encounter,
                population,
                presentation,
            }),
            simulation: raidNetworkSimulationPorts({
                combat,
                dungeon,
                encounter,
                foundation,
                population,
            }),
            admission: RaidOnlineStart.admission({
                options,
                foundation,
                controls,
                population,
                dungeon,
                outcome,
                encounter,
                combat,
                visual,
            }),
            publishConnection(online) {
                foundation.bindConnection(online);
            },
        }).start();
    }
}

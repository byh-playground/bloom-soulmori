import { RaidEmoteLifecycle } from './raid-emote-lifecycle.js';
import { RaidAuthorityClock } from './simulation/raid-clock.js';
import { RaidArcherFactory } from './raid-archer-authority.js';
import { SoulRemnants } from './soul-remnants.js';
import { SoulHazard } from './simulation/soul-hazard.js';
import { SoulLanding } from './simulation/soul-landing.js';
import * as THREE from '../vendor/three/three.module.js';
import { PresentedArcherFactory } from './raid-archer-factory.js';
import { RaidPopulation, ArenaConstraint, SoulBurst } from './raid-population-ports.js';

export class MountedRaidPopulation extends RaidPopulation {
    setupPopulationPorts({ combat, encounter, foundation, options, visual }) {
        const population = this;

        population.clock = new RaidAuthorityClock();
        const burst = new SoulBurst({
            spawnShockwaveRing: visual.spawnShockwaveRing,
            spawnDebris: visual.spawnDebris,
            spawnComicText: visual.spawnComicText,
        });
        population.spawnSoulBurst = burst.spawn.bind(burst);
        population.isSoulEmerging = RaidPopulation.isSoulEmerging;
        const arena = new ArenaConstraint({
            clamp: encounter.clamp,
            arenaEdge: foundation.COMBAT.arenaEdge,
        });
        population.clampArena = arena.clampArena.bind(arena);
        const archerOptions = {
            online: Boolean(options.onlineConfig),
            preview: options.preview,
            referenceArt: visual.referenceArt,
            clock: population.clock,
        };
        population.archers = visual.archerPresentation
            ? new PresentedArcherFactory({
                  ...archerOptions,
                  archerPresentation: visual.archerPresentation,
                  actors: visual.actors,
              })
            : new RaidArcherFactory({
                  ...archerOptions,
                  onCreate(unit) {
                      unit.body.userData.workerVisual = ['archer', unit.id, 'body'];
                      unit.head.userData.workerVisual = ['archer', unit.id, 'head'];
                  },
              });
        population.connect({
            clock: population.clock,
            createArcher: population.archers.createArcher.bind(population.archers),
            beginEmergence: (...args) => population.beginEmergence(...args),
            spawnSoulBurst: population.spawnSoulBurst,
            launchProfile: options.launchProfile,
            clearEntity: (actor) => combat.clearEntity(actor),
        });
        const lifecycle = new RaidEmoteLifecycle({
            preview: options.preview,
            referenceArt: visual.referenceArt,
            readRaidStatus: () => encounter.raid.status,
            players: population.players,
            readLocalId: () => population.localPlayerId,
            online: Boolean(options.onlineConfig),
            send: (bytes) => foundation.online?.sendEmote(bytes) === true,
        });
        foundation.emoteLifecycle = lifecycle;
        population.enableEmotes = lifecycle.enableEmotes.bind(lifecycle);
        population.destroyEmotes = lifecycle.destroyEmotes.bind(lifecycle);
    }
    preparePopulation({ attacks, combat, encounter, foundation, options, visual }) {
        const population = this;

        this.setupPopulationPorts({ combat, encounter, foundation, options, population, visual });
        const remnants = new SoulRemnants(THREE, {
            actors: visual.actors,
            effects: visual.effects,
            scene: visual.scene,
            readPlayer: () => population.player,
            resetArcherAction: attacks.resetArcherAction,
            beginEmergence: (unit, kind) => population.beginEmergence(unit, kind),
            spawnSoulBurst: population.spawnSoulBurst,
            players: () => population.players,
            planarDistance: encounter.planarDistance,
            toward: encounter.toward,
            clamp: encounter.clamp,
            combat: foundation.COMBAT,
            cue: foundation.cue,
        });
        population.remnants = remnants;
        population.soulWisps = remnants.soulWisps;
        population.removeWisp = remnants.removeWisp.bind(remnants);
        population.spawnSoulWisp = remnants.spawnSoulWisp.bind(remnants);
        population.restoreOwnedSouls = remnants.restoreOwnedSouls.bind(remnants);
        population.advanceSoulRemnants = remnants.advanceSoulRemnants.bind(remnants);
    }
    prepareSoulEmergence({ controls, dungeon, encounter, foundation }) {
        const population = this;

        const hazard = new SoulHazard({
            boss: encounter.boss,
            charge: foundation.charge,
            wave: foundation.wave,
            twins: foundation.twins,
            secondBoar: dungeon.secondBoar,
            planarDistance: encounter.planarDistance,
        });
        population.currentSoulHazard = hazard.currentSoulHazard.bind(hazard);
        const landing = new SoulLanding(THREE, {
            boss: encounter.boss,
            combat: foundation.COMBAT,
            wave: foundation.wave,
            charge: foundation.charge,
            planarDistance: encounter.planarDistance,
            nearestBody: dungeon.nearestBody,
            currentSoulHazard: population.currentSoulHazard,
            units: population.units,
            isSoulEmerging: population.isSoulEmerging,
            clampArena: population.clampArena,
        });
        population.soulLandingClearance = landing.soulLandingClearance.bind(landing);
        population.chooseSoulLanding = landing.chooseSoulLanding.bind(landing);
        const emergence = {
            raid: encounter.raid,
            clampArena: population.clampArena,
            chooseSoulLanding: population.chooseSoulLanding,
            planarDistance: encounter.planarDistance,
            toward: encounter.toward,
            clamp: encounter.clamp,
            setFlip: controls.setFlip,
            currentSoulHazard: population.currentSoulHazard,
            soulLandingClearance: population.soulLandingClearance,
        };
        population.beginEmergence = (unit, kind, direction) =>
            unit.beginEmergence(emergence, kind, direction);
        population.advanceEmergence = (unit) => unit.advanceEmergence(emergence);
    }
    createLocalParticipant({ options }) {
        const population = this;

        population.replacePlayer(
            options.onlineConfig
                ? population.placeholder()
                : population.joinPlayer(
                      population.localPlayerId,
                      {
                          ...options.launchProfile,
                          freshLoot: options.activeRun?.freshLoot === true,
                      },
                      0,
                      12,
                  ),
        );
    }
}

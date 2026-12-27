import { RaidAuthorityClock } from './simulation/raid-clock.js';
import { RaidArcherFactory } from './raid-archer-authority.js';
import { SoulRemnants } from './soul-remnants.js';
import { SoulHazard } from './simulation/soul-hazard.js';
import { SoulLanding } from './simulation/soul-landing.js';
import * as THREE from '../vendor/three/three.module.js';
import { PresentedArcherFactory } from './raid-archer-factory.js';
import {
    createRaidEmoteLifecycle,
    createArenaConstraint,
    createSoulBurst,
    isSoulEmerging,
} from './raid-population-ports.js';

function setupPopulationPorts({ combat, encounter, foundation, options, population, visual }) {
    population.clock = new RaidAuthorityClock();
    population.spawnSoulBurst = createSoulBurst({
        spawnShockwaveRing: visual.spawnShockwaveRing,
        spawnDebris: visual.spawnDebris,
        spawnComicText: visual.spawnComicText,
    });
    population.isSoulEmerging = isSoulEmerging;
    population.clampArena = createArenaConstraint({
        clamp: encounter.clamp,
        arenaEdge: foundation.COMBAT.arenaEdge,
    });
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
    Object.assign(
        population,
        createRaidEmoteLifecycle({
            preview: options.preview,
            referenceArt: visual.referenceArt,
            readRaidStatus: () => encounter.raid.status,
            readEmotes: () => foundation.emotes,
            writeEmotes(value) {
                foundation.emotes = value;
            },
            players: population.players,
            readLocalId: () => population.localPlayerId,
            online: Boolean(options.onlineConfig),
            send: (bytes) => foundation.online?.sendEmote(bytes) === true,
        }),
    );
}

export function preparePopulation({
    attacks,
    combat,
    encounter,
    foundation,
    options,
    population,
    visual,
}) {
    setupPopulationPorts({ combat, encounter, foundation, options, population, visual });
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

export function prepareSoulEmergence({ controls, dungeon, encounter, foundation, population }) {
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

export function createLocalParticipant({ options, population }) {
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

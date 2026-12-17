import { createRaidArcherAuthorityFactory } from './raid-archer-authority.js';
import { createArcherEmergence } from './simulation/archer-emergence.js';
import { createSoulRemnants } from './soul-remnants.js';
import { createSoulHazard } from './simulation/soul-hazard.js';
import { createSoulLanding } from './simulation/soul-landing.js';
import * as THREE from '../vendor/three/three.module.js';
import { createRaidArcherFactory } from './raid-archer-factory.js';
import {
    createRaidPopulation,
    createRaidEmoteLifecycle,
    createArenaConstraint,
    createSoulBurst,
    isSoulEmerging,
} from './raid-population-ports.js';

function setupPopulationPorts({ combat, encounter, foundation, options, population, visual }) {
    population.clock = { simTick: 0, simTimeMs: 0, castSequence: 0, nextUnitId: 100 };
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
    Object.assign(
        population,
        visual.archerPresentation
            ? createRaidArcherFactory({
                  ...archerOptions,
                  archerPresentation: visual.archerPresentation,
                  actors: visual.actors,
              })
            : createRaidArcherAuthorityFactory({
                  ...archerOptions,
                  onCreate(unit) {
                      unit.body.userData.workerVisual = ['archer', unit.id, 'body'];
                      unit.head.userData.workerVisual = ['archer', unit.id, 'head'];
                  },
              }),
    );
    const roster = createRaidPopulation({
        clock: population.clock,
        createArcher: population.createArcher,
        beginEmergence: (...args) => population.beginEmergence(...args),
        spawnSoulBurst: population.spawnSoulBurst,
        launchProfile: options.launchProfile,
        clearEntity: (actor) => combat.clearEntity(actor),
    });
    // Preserve the roster's live getters rather than copying the initial local body and seat.
    Object.defineProperties(population, Object.getOwnPropertyDescriptors(roster));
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
    ({
        soulWisps: population.soulWisps,
        removeWisp: population.removeWisp,
        spawnSoulWisp: population.spawnSoulWisp,
        restoreOwnedSouls: population.restoreOwnedSouls,
        advanceSoulRemnants: population.advanceSoulRemnants,
    } = createSoulRemnants(THREE, {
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
    }));
}

export function prepareSoulEmergence({ controls, dungeon, encounter, foundation, population }) {
    population.currentSoulHazard = createSoulHazard({
        boss: encounter.boss,
        charge: foundation.charge,
        wave: foundation.wave,
        twins: foundation.twins,
        secondBoar: dungeon.secondBoar,
        planarDistance: encounter.planarDistance,
    });
    ({
        soulLandingClearance: population.soulLandingClearance,
        chooseSoulLanding: population.chooseSoulLanding,
    } = createSoulLanding(THREE, {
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
    }));
    ({ beginEmergence: population.beginEmergence, advanceEmergence: population.advanceEmergence } =
        createArcherEmergence({
            raid: encounter.raid,
            clampArena: population.clampArena,
            chooseSoulLanding: population.chooseSoulLanding,
            planarDistance: encounter.planarDistance,
            toward: encounter.toward,
            clamp: encounter.clamp,
            setFlip: controls.setFlip,
            currentSoulHazard: population.currentSoulHazard,
            soulLandingClearance: population.soulLandingClearance,
        }));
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

import { createArcherEmergence } from './archer-emergence.js';
import { createSoulRemnants } from './soul-remnants.js';
import { disposeGroup } from './raid-scene-resources.js';
import { createArcherState } from './archer-state.js';
import { createSoulHazard } from './soul-hazard.js';
import { createSoulLanding } from './soul-landing.js';
import { ArcherSpecialties } from './archer-specialties.js';
import { normalizeLook } from '../progression/looks.js';
import { createArcherLook } from './archer-looks.js';
import { addArcherProps } from './archer-props.js';
import { createRaidEmotes } from '../ui/raid-emotes.js';
import { createDashRules, DUNGEON } from './rules.js';
import { RaidParticipant } from './participant.js';
import { UNIT_POSES, capturePose, restorePose } from './checkpoint.js';
import { RaidLimbPose } from './render-presentation.js';
import * as THREE from 'three';

// Owns active/retired archer entities, soul identity and local participant bindings.
function releaseRetiredSouls(mountState) {
    for (const soul of mountState.population.retiredSouls.values()) disposeGroup(soul.root);
    mountState.population.retiredSouls.clear();
}

function createArcherRig(mountState, look, isUserSoul) {
    const { makePart } = mountState.visual.archerPresentation;
    const root = new THREE.Group();
    const spiritOpts = isUserSoul
        ? {
              transparent: true,
              opacity: 0.52,
              emissive: 0x7c3aed,
              emissiveIntensity: 0.45,
              castShadow: false,
          }
        : {};

    const rig = new THREE.Group();
    const appearance = { THREE, makePart, rig, look, isUserSoul, spiritOpts };
    const { legL, legR, body, head } = createArcherLook(appearance);
    const { armL, armR, bowPivot, bowString, nockedArrow } = addArcherProps(appearance);
    root.add(rig);
    const parts = {
        root,
        rig,
        legL,
        legR,
        armL,
        armR,
        bowPivot,
        bowString,
        nockedArrow,
        body,
        head,
    };
    if (
        isUserSoul &&
        mountState.options.onlineConfig &&
        !mountState.population.soulBindPoses.has(look)
    )
        mountState.population.soulBindPoses.set(
            look,
            UNIT_POSES.map((key) => capturePose(parts[key])),
        );
    return parts;
}

function createArcher(mountState, opts) {
    const { isPlayer = false, isUserSoul = false, x, z, styleIdx = 0, participant } = opts;
    const profile = participant.profile;
    const hp = isUserSoul ? DUNGEON.soulHp : profile.hp;
    const look = normalizeLook(profile.look);
    const specialty =
        isPlayer && !mountState.options.preview && !mountState.visual.referenceArt
            ? ArcherSpecialties.forLook(look)
            : null;
    const dash = createDashRules(profile, specialty);
    const id = opts.id ?? mountState.population.clock.nextUnitId++;
    const prior = isUserSoul && mountState.population.retiredSouls.get(id);
    const reuse =
        prior && prior.ownerId === opts.ownerId && prior.participant.profile.look === profile.look;
    const parts = reuse ? prior : mountState.population.createArcherRig(look, isUserSoul);
    if (reuse) {
        mountState.population.retiredSouls.delete(id);
        const poses = mountState.population.soulBindPoses.get(look);
        for (let i = 0; i < UNIT_POSES.length; i++) restorePose(parts[UNIT_POSES[i]], poses[i]);
    }
    parts.root.position.set(x, 0, z);
    const unit = createArcherState(THREE, {
        isPlayer,
        isUserSoul,
        parts,
        id,
        participant,
        specialty,
        dash,
        hp,
        ownerId: opts.ownerId,
        styleIdx,
    });
    const actor = mountState.visual.actors.create(unit, { mode: opts.mode, poses: UNIT_POSES });
    actor.add(unit, RaidLimbPose);
    return unit;
}

function spawnSoulBurst(mountState, pos, label) {
    mountState.visual.spawnShockwaveRing(pos, 2.8, 0xc4b5fd);
    mountState.visual.spawnDebris(pos, 0xc4b5fd, 12, 6);
    if (label) mountState.visual.spawnComicText(pos, label, '#e9d5ff', '19px');
}

function isSoulEmerging(mountState, u) {
    return u.isUserSoul && u.emergence > 0;
}

function clampArena(mountState, p) {
    p.x = mountState.encounter.clamp(
        p.x,
        -mountState.foundation.COMBAT.arenaEdge,
        mountState.foundation.COMBAT.arenaEdge,
    );
    p.z = mountState.encounter.clamp(
        p.z,
        -mountState.foundation.COMBAT.arenaEdge,
        mountState.foundation.COMBAT.arenaEdge,
    );
    return p;
}

function spawnUserSoulAtPlayer(mountState, owner, deathPos, direction) {
    const soul = mountState.population.createArcher({
        isUserSoul: true,
        x: deathPos.x,
        z: deathPos.z,
        styleIdx: mountState.population.units.length + 1,
        participant: owner.participant,
        ownerId: owner.id,
    });
    soul.lastMove.copy(direction);
    soul.root.rotation.y = Math.atan2(direction.x, direction.z);
    mountState.population.beginEmergence(soul, 'born', direction);
    mountState.population.units.push(soul);
    mountState.population.spawnSoulBurst(deathPos, null);
    return soul;
}

function joinPlayer(mountState, id, profile, x, z, nickname = '') {
    if (typeof id !== 'string' || !id || mountState.population.players.has(id)) {
        throw Error('잘못된 레이드 참가자');
    }
    const participant = new RaidParticipant(profile);
    const body = mountState.population.createArcher({
        isPlayer: true,
        mode: id === mountState.population.localPlayerId ? 'predicted' : 'interpolated',
        id:
            mountState.population.clock.simTick === 0 && mountState.population.players.size === 0
                ? 0
                : mountState.population.clock.nextUnitId++,
        x,
        z,
        participant,
    });
    body.nickname = nickname;
    mountState.population.players.set(id, body);
    mountState.population.units.push(body);
    return body;
}

function placeholder(mountState) {
    const body = mountState.population.createArcher({
        isPlayer: true,
        mode: 'predicted',
        id: -1,
        x: 0,
        z: 12,
        participant: new RaidParticipant(mountState.options.launchProfile),
    });
    body.root.visible = false;
    return body;
}

function enableEmotes(mountState) {
    if (
        mountState.options.preview ||
        mountState.visual.referenceArt ||
        mountState.encounter.raid.status !== 'playing'
    )
        return;
    if (mountState.foundation.emotes) {
        mountState.foundation.emotes.setConnected(true);
        return;
    }
    mountState.foundation.emotes = createRaidEmotes({
        controls: document.getElementById('raid-emotes'),
        players: mountState.population.players,
        localId: mountState.population.localPlayerId,
        send: (bytes) =>
            mountState.encounter.raid.status === 'playing' &&
            (!mountState.options.onlineConfig ||
                mountState.foundation.online?.sendEmote(bytes) === true),
        point: new THREE.Vector3(),
    });
}

function destroyEmotes(mountState) {
    mountState.foundation.emotes?.destroy();
    mountState.foundation.emotes = null;
}

function setLocalBody(mountState, body) {
    if (mountState.population.player.id === -1 && mountState.population.player !== body) {
        mountState.combat.clearEntity(mountState.population.player);
    }
    mountState.population.player = body;
}

export function bindPopulationPorts(mountState) {
    mountState.population.releaseRetiredSouls = releaseRetiredSouls.bind(null, mountState);
    mountState.population.createArcherRig = createArcherRig.bind(null, mountState);
    mountState.population.createArcher = createArcher.bind(null, mountState);
    mountState.population.spawnSoulBurst = spawnSoulBurst.bind(null, mountState);
    mountState.population.isSoulEmerging = isSoulEmerging.bind(null, mountState);
    mountState.population.clampArena = clampArena.bind(null, mountState);
    mountState.population.spawnUserSoulAtPlayer = spawnUserSoulAtPlayer.bind(null, mountState);
    mountState.population.joinPlayer = joinPlayer.bind(null, mountState);
    mountState.population.placeholder = placeholder.bind(null, mountState);
    mountState.population.enableEmotes = enableEmotes.bind(null, mountState);
    mountState.population.destroyEmotes = destroyEmotes.bind(null, mountState);
    mountState.population.setLocalBody = setLocalBody.bind(null, mountState);
}

export function preparePopulation(mountState) {
    ({
        soulWisps: mountState.population.soulWisps,
        removeWisp: mountState.population.removeWisp,
        spawnSoulWisp: mountState.population.spawnSoulWisp,
        restoreOwnedSouls: mountState.population.restoreOwnedSouls,
        advanceSoulRemnants: mountState.population.advanceSoulRemnants,
    } = createSoulRemnants(THREE, {
        actors: mountState.visual.actors,
        effects: mountState.visual.effects,
        scene: mountState.visual.scene,
        readPlayer: () => mountState.population.player,
        resetArcherAction: mountState.attacks.resetArcherAction,
        beginEmergence: (unit, kind) => mountState.population.beginEmergence(unit, kind),
        spawnSoulBurst: mountState.population.spawnSoulBurst,
        players: () => mountState.population.players,
        planarDistance: mountState.encounter.planarDistance,
        toward: mountState.encounter.toward,
        clamp: mountState.encounter.clamp,
        combat: mountState.foundation.COMBAT,
        cue: mountState.foundation.cue,
    }));
    mountState.population.clock = { simTick: 0, simTimeMs: 0, castSequence: 0, nextUnitId: 100 };
    mountState.population.units = [];
    mountState.population.players = new Map();
    mountState.population.localPlayerId = 'local';
    // A rig can only return during the correction that removed its predicted soul.
    // The simulation state and registry handles always belong to the new birth.
    mountState.population.retiredSouls = new Map();
    mountState.population.soulBindPoses = new Map();
}

export function prepareSoulEmergence(mountState) {
    mountState.population.currentSoulHazard = createSoulHazard({
        boss: mountState.encounter.boss,
        charge: mountState.foundation.charge,
        wave: mountState.foundation.wave,
        twins: mountState.foundation.twins,
        secondBoar: mountState.dungeon.secondBoar,
        planarDistance: mountState.encounter.planarDistance,
    });
    ({
        soulLandingClearance: mountState.population.soulLandingClearance,
        chooseSoulLanding: mountState.population.chooseSoulLanding,
    } = createSoulLanding(THREE, {
        boss: mountState.encounter.boss,
        combat: mountState.foundation.COMBAT,
        wave: mountState.foundation.wave,
        charge: mountState.foundation.charge,
        planarDistance: mountState.encounter.planarDistance,
        nearestBody: mountState.dungeon.nearestBody,
        currentSoulHazard: mountState.population.currentSoulHazard,
        units: mountState.population.units,
        isSoulEmerging: mountState.population.isSoulEmerging,
        clampArena: mountState.population.clampArena,
    }));
    ({
        beginEmergence: mountState.population.beginEmergence,
        advanceEmergence: mountState.population.advanceEmergence,
    } = createArcherEmergence({
        raid: mountState.encounter.raid,
        clampArena: mountState.population.clampArena,
        chooseSoulLanding: mountState.population.chooseSoulLanding,
        planarDistance: mountState.encounter.planarDistance,
        toward: mountState.encounter.toward,
        clamp: mountState.encounter.clamp,
        setFlip: mountState.controls.setFlip,
        currentSoulHazard: mountState.population.currentSoulHazard,
        soulLandingClearance: mountState.population.soulLandingClearance,
    }));
}

export function createLocalParticipant(mountState) {
    mountState.population.player = mountState.options.onlineConfig
        ? mountState.population.placeholder()
        : mountState.population.joinPlayer(
              mountState.population.localPlayerId,
              {
                  ...mountState.options.launchProfile,
                  freshLoot: mountState.options.activeRun?.freshLoot === true,
              },
              0,
              12,
          );
}

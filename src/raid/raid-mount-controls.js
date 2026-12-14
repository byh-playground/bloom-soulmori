import { createRaidHudBridge } from '../ui/raid-hud-bridge.js';
import { mountRaidControls } from './raid-controls.js';
import { DASH_ROLL_RECOVERY_MS } from './dash-roll.js';
import { time } from './rules.js';
import * as THREE from 'three';
import { canUseResonance } from './resonance.js';
import { spendRoll } from './raid-mount-shared.js';

// Binds hardware inputs and combat HUD to the current session.
function getInputDirection(mountState, u, axes = null) {
    const x = axes ? (axes[0] - 128) / 127 : u.participant.moveX;
    const y = axes ? (axes[1] - 128) / 127 : u.participant.moveY;
    const strength = Math.min(1, Math.hypot(x, y));
    const d = mountState.controls.inputDirection.set(x + y, 0, y - x);
    if (d.lengthSq() > 0) d.normalize().multiplyScalar(strength);
    return d;
}

function canStartDash(mountState, u) {
    return (
        mountState.encounter.raid.status === 'playing' &&
        u.dashCharges > 0 &&
        u.dashRemaining <= 0 &&
        !u.airborne &&
        u.landing <= 0 &&
        u.hp > 0 &&
        !mountState.population.isSoulEmerging(u)
    );
}

function startDash(mountState, u, requestedDir = null) {
    if (!mountState.controls.canStartDash(u)) return false;
    const d = requestedDir && requestedDir.lengthSq() > 0.01 ? requestedDir : u.lastMove;
    u.dashDirection.copy(d).normalize();
    u.dashRemaining = time.start(u.dash.durationMs);
    spendRoll(u, time);
    u.dashVisualClock = time.start(u.dash.durationMs + DASH_ROLL_RECOVERY_MS);
    u.root.rotation.y = Math.atan2(u.dashDirection.x, u.dashDirection.z);
    if (u.isPlayer) {
        if (u === mountState.population.player) {
            mountState.foundation.cue('dash');
            mountState.visual.triggerShake(0.12);
        }
        mountState.visual.spawnDebris(u.root.position, 0xbae6fd, 5, 4);
    }
    return true;
}

function setFlip(mountState, u, angle) {
    if (u.rig.rotation.x !== angle) u.rig.rotation.x = angle;
    u.rig.position.y = 0.9 - 0.9 * Math.cos(angle);
    u.rig.position.z = -0.9 * Math.sin(angle);
}

export function bindControlsPorts(mountState) {
    mountState.controls.getInputDirection = getInputDirection.bind(null, mountState);
    mountState.controls.canStartDash = canStartDash.bind(null, mountState);
    mountState.controls.startDash = startDash.bind(null, mountState);
    mountState.controls.setFlip = setFlip.bind(null, mountState);
}

export function bindRaidInputAndHud(mountState) {
    mountState.controls.view = mountState.visual.renderer.domElement;
    mountState.controls.onActionModeChange = () => {};
    ({
        commands: mountState.controls.commands,
        resizeView: mountState.controls.resizeView,
        resetInputs: mountState.controls.resetInputs,
    } = mountRaidControls(
        {
            view: mountState.controls.view,
            camera: mountState.visual.camera,
            renderer: mountState.visual.renderer,
            referenceArt: mountState.visual.referenceArt,
            artView: mountState.visual.artView,
            settings: mountState.foundation.settings,
            settingsToggle: mountState.foundation.settingsToggle,
            destroyEmotes: mountState.population.destroyEmotes,
            preview: mountState.options.preview,
            onlineConfig: mountState.options.onlineConfig,
            onlineReady: () => mountState.foundation.onlineReady,
            active: () =>
                !mountState.options.preview &&
                mountState.population.player.participant.phase !== 'eliminated' &&
                (mountState.options.onlineConfig
                    ? mountState.foundation.onlineReady && !mountState.outcome.settlement.result
                    : mountState.encounter.raid.status === 'playing'),
            canResonate: () =>
                canUseResonance(mountState.population.player) &&
                (!mountState.dungeon.dungeon?.active ||
                    Boolean(mountState.weapons.findBowTarget(mountState.population.player))),
            onMovementChange: () => mountState.controls.onActionModeChange(),
            sendOnline: (payload) => mountState.foundation.online?.submit(payload) === true,
            playing: () => mountState.encounter.raid.status === 'playing',
        },
        mountState.visual.zoomLevel,
    ));
    ({
        neutralInput: mountState.controls.neutralInput,
        sampleInput: mountState.controls.sampleInput,
    } = mountState.controls.commands);
    mountState.controls.inputDirection = new THREE.Vector3();
    ({
        updateRaidHud: mountState.controls.updateRaidHud,
        spectatorTarget: mountState.controls.spectatorTarget,
    } = createRaidHudBridge({
        players: mountState.population.players,
        readPlayer: () => mountState.population.player,
        firstRaid: mountState.options.firstRaid,
        boss: mountState.encounter.boss,
        combat: mountState.foundation.COMBAT,
        dungeonTier: mountState.options.dungeonTier,
        equippedWeapon: mountState.encounter.equippedWeapon,
        onlineConfig: mountState.options.onlineConfig,
        rehearsal: mountState.options.rehearsal,
        roomNotice: mountState.dungeon.roomNotice,
        dungeon: mountState.dungeon.dungeon,
        raid: mountState.encounter.raid,
        fieldLoot: mountState.dungeon.fieldLoot,
        commands: mountState.controls.commands,
        resetInputs: mountState.controls.resetInputs,
        view: mountState.controls.view,
        onlineReady: () => mountState.foundation.onlineReady,
        readTick: () => mountState.population.clock.simTick,
        settlement: mountState.outcome.settlement,
        units: mountState.population.units,
        isSoulEmerging: mountState.population.isSoulEmerging,
        currentSoulHazard: mountState.population.currentSoulHazard,
        planarDistance: mountState.encounter.planarDistance,
        canStartDash: mountState.controls.canStartDash,
        findBowTarget: mountState.weapons.findBowTarget,
        soulWisps: mountState.population.soulWisps,
        shouldDraw: () =>
            !mountState.options.preview &&
            !mountState.visual.referenceArt &&
            !mountState.foundation.replayingRaid &&
            mountState.foundation.authorityTick === null,
    }));
    mountState.controls.onActionModeChange = mountState.controls.updateRaidHud;
}

import {
    createRaidPresentationFeed,
    startRaidOnlineFrames,
    updateOnlineBadge,
} from './raid-online-frames.js';
import { createOnlineNameLabels, showRaidRecovery } from '../ui/online-raid-ui.js';
import { RaidVisualCorrections } from './raid-visual-corrections.js';
import { normalizeLook } from '../progression/looks.js';
import { prepareRaidOverlay } from '../ui/raid-hud.js';
import { DUNGEON, DT } from './rules.js';
import { loadRaidSession, removeRaidSession, storeRaidSession } from './entry.js';
import { createRaidConnection } from './online-client.js';
import { raidNetworkSimulationPorts } from './raid-mount-network-simulation.js';
import { RAID_RENDER_MIN_HZ } from './render-presentation.js';
import * as THREE from 'three';
import { waitForGpu } from '../vendor/gamekit/three-kit.js';
import { ROLLBACK_BLEND_MS, BOSS_FLASH_INTENSITY } from './raid-mount-shared.js';

// Owns multiplayer admission, rollback hooks and confirmed result publication.
// Rollback predicts one combat step per command tick. The relay seals input only.
function updateOnlineRaidState(mountState, status, failed) {
    mountState.foundation.onlineReady = status === '온라인';
    document.getElementById('raid-mode').textContent = status;
    mountState.controls.updateRaidHud();
    if (mountState.foundation.onlineReady) {
        mountState.population.enableEmotes();
        mountState.foundation.loading.hidden = true;
        mountState.controls.resetInputs();
    } else {
        mountState.controls.resetInputs();
        mountState.foundation.settings.hidePopover();
        mountState.foundation.emotes?.setConnected(false);
        mountState.foundation.loading.hidden = false;
        showRaidRecovery(mountState.foundation.loading, status, failed, () =>
            mountState.options.routeTo('/', true),
        );
    }
}

function acceptRaidIdentity(mountState, id) {
    if (id !== mountState.population.localPlayerId) {
        if (mountState.population.localPlayerId === 'local')
            mountState.foundation.emotes?.assignLocalId(id);
        else mountState.population.destroyEmotes();
    }
    mountState.population.localPlayerId = id;
}

function applyOnlineCorrection(mountState, event, visualCorrections) {
    mountState.population.releaseRetiredSouls();
    visualCorrections.markVisualCorrection(event);
    mountState.combat.resetRaidEffects(event.type === 'reconciled');
    mountState.combat.updatePresentation(DT);
    // Reconciliation publishes the HUD once in onApplied after any fresh steps.
    // A disconnect resets prediction outside advanceFrame and has no such callback.
    if (event.type === 'prediction-reset') mountState.controls.updateRaidHud();
}

function createOnlineCorrections(mountState) {
    return new RaidVisualCorrections({
        THREE,
        actors: mountState.visual.actors,
        camera: mountState.visual.camera,
        playerRing: mountState.markers.playerRing,
        boss: mountState.encounter.boss,
        chestMain: mountState.encounter.chestMain,
        flashing: mountState.visual.flashing,
        getPlayer: () => mountState.population.player,
        writeFlash: (strength) => {
            mountState.presentation.correctedFlash = strength;
        },
        durationMs: ROLLBACK_BLEND_MS,
        flashIntensity: BOSS_FLASH_INTENSITY,
    });
}

function openRaidSession(mountState, healthUrl, onTick, hooks) {
    const previousSession = loadRaidSession(mountState.options.activeRun, healthUrl);
    return createRaidConnection({
        healthUrl,
        tier: mountState.options.dungeonTier,
        meta: {
            loadout: mountState.options.activeRun.loadout,
            look: normalizeLook(mountState.options.activeRun.look),
            guest: mountState.options.onlineConfig.guest,
            freshLoot: mountState.options.activeRun.freshLoot === true,
        },
        resumeCredentials: previousSession?.ticket ? previousSession : null,
        previousChannel: previousSession?.channel ?? mountState.options.activeRun.previousChannel,
        onEmote(id, bytes) {
            mountState.foundation.emotes?.receive(id, bytes);
        },
        onWelcome: acceptRaidIdentity.bind(null, mountState),
        onMissedRound() {
            // The previous room ended before our scheduled activation. Keep
            // the progression ticket and request a fresh seat, without loot.
            removeRaidSession(mountState.options.activeRun.id);
            location.reload();
        },
        onCredentials(credentials) {
            storeRaidSession(mountState.options.activeRun, healthUrl, credentials);
        },
        onCheckpoint: mountState.combat.makeCheckpoint,
        onTick,
        onConfirmedBoundary(boundary) {
            mountState.dungeon.publishLoot(boundary);
            mountState.outcome.settlement.observe(
                mountState.encounter.raid,
                boundary,
                mountState.outcome.settlementFacts,
            );
        },
        onState: updateOnlineRaidState.bind(null, mountState),
        ...hooks,
    });
}

async function prepareOnlineLobby(mountState) {
    const badge = document.getElementById('multiplayer-status');
    mountState.foundation.online.controller.mountBadge(badge);
    badge.querySelector('details').addEventListener('toggle', (event) => {
        if (!event.target.open && badge.contains(document.activeElement)) {
            mountState.controls.view.focus({ preventScroll: true });
        }
    });
    // Paint the actual lobby controls and composited world before joining.
    // A WebGL fence alone can't cover the browser's separate UI raster work.
    mountState.population.enableEmotes();
    updateOnlineBadge(mountState.foundation.online, performance.now());
    await prepareRaidOverlay(mountState.foundation.loading);
    await waitForGpu(mountState.visual.renderer);
}

function paintOnlineFinale(mountState, now) {
    if (mountState.encounter.finaleClock.started === null) return false;
    // Keep sampling the local camera and effects after the battle ends.
    const delta = Math.max(0, now - mountState.encounter.finaleClock.lastFrame);
    if (delta > 0) mountState.visual.advanceEffects(Math.min(0.5, delta / 1000));
    mountState.encounter.finaleClock.lastFrame = now;
    mountState.presentation.renderRaid({ frameTimeMs: now });
    return true;
}

async function startOnline(mountState) {
    const visualCorrections = createOnlineCorrections(mountState);
    const simulation = raidNetworkSimulationPorts(mountState);
    const feed = createRaidPresentationFeed(
        mountState.visual.actors,
        visualCorrections,
        () => mountState.dungeon.dungeon?.roomKey ?? null,
    );
    mountState.foundation.online = openRaidSession(
        mountState,
        mountState.options.onlineConfig.healthUrl,
        simulation.tick,
        {
            onStart(message) {
                simulation.prime(message, visualCorrections);
                feed.reset(mountState.foundation.online);
            },
            onRestore(snapshot) {
                simulation.restore(snapshot, visualCorrections, (soul) => {
                    mountState.visual.actors.destroy(soul);
                    visualCorrections.removeActorTracks(soul);
                    mountState.population.retiredSouls.set(soul.id, soul);
                });
            },
            onCorrection(event) {
                applyOnlineCorrection(mountState, event, visualCorrections);
                feed.correct(event.type);
            },
        },
    );
    const syncNames = createOnlineNameLabels(
        mountState.markers.labels,
        new THREE.Vector3(),
        DUNGEON.rescueRadius,
    );
    const localDebug =
        mountState.presentation.debug && ['localhost', '127.0.0.1'].includes(location.hostname);
    const minHz =
        localDebug && mountState.visual.paramsArt.get('qaGraphics') === '1'
            ? 5
            : RAID_RENDER_MIN_HZ;
    await prepareOnlineLobby(mountState);
    const connected = mountState.foundation.online.connect();
    startRaidOnlineFrames(mountState.foundation.online, feed, {
        minHz,
        updateRaidHud: mountState.controls.updateRaidHud,
        paintFinale: paintOnlineFinale.bind(null, mountState),
        paintActors(now, viewFrame) {
            mountState.visual.actors.registry.present(viewFrame, () => {
                visualCorrections.present(now, () => {
                    mountState.presentation.renderActorFrame(now, viewFrame);
                    syncNames(
                        mountState.population.players,
                        mountState.population.localPlayerId,
                        mountState.markers.soulOwners.owners,
                        mountState.visual.camera,
                    );
                });
            });
        },
        debug: localDebug,
        getPlayerId: () => mountState.population.localPlayerId,
        makeCheckpoint: mountState.combat.makeCheckpoint,
    });
    await connected;
}

export function createOnlineRaidStart(mountState) {
    return () => startOnline(mountState);
}

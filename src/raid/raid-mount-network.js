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

function primeOnlineRaid(mountState, message, visualCorrections) {
    mountState.population.releaseRetiredSouls();
    visualCorrections.resetVisualCorrections();
    if (message.snapshot) mountState.combat.loadCheckpoint(JSON.parse(message.snapshot));
    else {
        mountState.foundation.campaignRng.state = message.seed;
        mountState.encounter.boss.patternSeed = message.seed;
        mountState.dungeon.dungeon?.restart(message.seed);
        mountState.dungeon.fieldLoot?.reset(message.seed);
        mountState.dungeon.syncDungeonBoss();
    }
    mountState.dungeon.lootTimeline.clear();
    mountState.dungeon.lootRevision = -1;
    mountState.dungeon.stageLoot(message.tick - 1);
}

function restoreOnlineRaid(mountState, snapshot, visualCorrections) {
    for (const tick of mountState.dungeon.lootTimeline.keys())
        if (tick >= snapshot.simTick) mountState.dungeon.lootTimeline.delete(tick);
    mountState.dungeon.lootRevision = -1;
    visualCorrections.rememberRollbackPositions();
    mountState.foundation.replayingRaid = true;
    try {
        mountState.population.releaseRetiredSouls();
        mountState.combat.loadCheckpoint(snapshot, (soul) => {
            mountState.visual.actors.destroy(soul);
            visualCorrections.removeActorTracks(soul);
            mountState.population.retiredSouls.set(soul.id, soul);
        });
        mountState.dungeon.stageLoot(snapshot.simTick - 1);
    } finally {
        mountState.foundation.replayingRaid = false;
    }
}

function tickOnlineRaid(mountState, commands, { tick, membership, resimulating }) {
    mountState.foundation.replayingRaid =
        resimulating || mountState.foundation.online.connection.confirmedBacklog > 6;
    mountState.foundation.authorityTick = tick;
    try {
        for (const event of membership) mountState.combat.applyMembership(event);
        mountState.combat.advanceRaidTick(commands);
        mountState.dungeon.stageLoot(tick);
    } finally {
        mountState.foundation.replayingRaid = false;
        mountState.foundation.authorityTick = null;
    }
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

function openRaidSession(mountState, healthUrl, hooks) {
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
        onWelcome: mountState.network.acceptRaidIdentity,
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
        onTick: mountState.network.tickOnlineRaid,
        onConfirmedBoundary(boundary) {
            mountState.dungeon.publishLoot(boundary);
            mountState.outcome.settlement.observe(
                mountState.encounter.raid,
                boundary,
                mountState.outcome.settlementFacts,
            );
        },
        onState: mountState.network.updateOnlineRaidState,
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
    const visualCorrections = mountState.network.createOnlineCorrections();
    const feed = createRaidPresentationFeed(
        mountState.visual.actors,
        visualCorrections,
        () => mountState.dungeon.dungeon?.roomKey ?? null,
    );
    mountState.foundation.online = mountState.network.openRaidSession(
        mountState.options.onlineConfig.healthUrl,
        {
            onStart(message) {
                mountState.network.primeOnlineRaid(message, visualCorrections);
                feed.reset(mountState.foundation.online);
            },
            onRestore(snapshot) {
                mountState.network.restoreOnlineRaid(snapshot, visualCorrections);
            },
            onCorrection(event) {
                mountState.network.applyOnlineCorrection(event, visualCorrections);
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
    await mountState.network.prepareOnlineLobby();
    const connected = mountState.foundation.online.connect();
    startRaidOnlineFrames(mountState.foundation.online, feed, {
        minHz,
        updateRaidHud: mountState.controls.updateRaidHud,
        paintFinale: mountState.network.paintOnlineFinale,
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

export function bindNetworkPorts(mountState) {
    mountState.network.updateOnlineRaidState = updateOnlineRaidState.bind(null, mountState);
    mountState.network.acceptRaidIdentity = acceptRaidIdentity.bind(null, mountState);
    mountState.network.primeOnlineRaid = primeOnlineRaid.bind(null, mountState);
    mountState.network.restoreOnlineRaid = restoreOnlineRaid.bind(null, mountState);
    mountState.network.tickOnlineRaid = tickOnlineRaid.bind(null, mountState);
    mountState.network.applyOnlineCorrection = applyOnlineCorrection.bind(null, mountState);
    mountState.network.createOnlineCorrections = createOnlineCorrections.bind(null, mountState);
    mountState.network.openRaidSession = openRaidSession.bind(null, mountState);
    mountState.network.prepareOnlineLobby = prepareOnlineLobby.bind(null, mountState);
    mountState.network.paintOnlineFinale = paintOnlineFinale.bind(null, mountState);
    mountState.network.startOnline = startOnline.bind(null, mountState);
}

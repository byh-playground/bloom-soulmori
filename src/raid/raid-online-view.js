import { OnlineNameLabels } from '../ui/online-raid-ui.js';
import { RaidVisualCorrections } from './raid-visual-corrections.js';
import { DUNGEON, DT } from './simulation/rules.js';
import { RAID_RENDER_MIN_HZ } from './render-presentation.js';
import { ROLLBACK_BLEND_MS, BOSS_FLASH_INTENSITY } from './raid-mount-shared.js';
import * as THREE from 'three';

function paintFinale({ finaleClock, advanceEffects, renderRaid }, now) {
    if (finaleClock.started === null) return false;
    // Keep sampling the local camera and effects after the battle ends.
    const delta = Math.max(0, now - finaleClock.lastFrame);
    if (delta > 0) advanceEffects(Math.min(0.5, delta / 1000));
    finaleClock.lastFrame = now;
    renderRaid({ frameTimeMs: now });
    return true;
}

function onlineViewFrames(options, corrections) {
    const {
        labels,
        actors,
        readPlayerId,
        players,
        readSoulOwners,
        camera,
        renderActorFrame,
        updateRaidHud,
        makeCheckpoint,
        debug,
        qaGraphics,
    } = options;
    const nameLabels = new OnlineNameLabels(labels, new THREE.Vector3(), DUNGEON.rescueRadius);
    const localDebug = debug && ['localhost', '127.0.0.1'].includes(location.hostname);
    return {
        minHz: localDebug && qaGraphics ? 5 : RAID_RENDER_MIN_HZ,
        updateRaidHud,
        paintFinale: (now) => paintFinale(options, now),
        paintActors(now, viewFrame) {
            actors.registry.present(viewFrame, () => {
                corrections.present(now, () => {
                    renderActorFrame(now, viewFrame);
                    nameLabels.syncNames(players, readPlayerId(), readSoulOwners(), camera);
                });
            });
        },
        debug: localDebug,
        getPlayerId: readPlayerId,
        makeCheckpoint,
    };
}

export function createRaidOnlineView(options) {
    const {
        actors,
        readRoomKey,
        camera,
        playerRing,
        boss,
        chestMain,
        flashing,
        readPlayer,
        writeFlash,
        saveRetiredSoul,
        releaseRetiredSouls,
        resetRaidEffects,
        updatePresentation,
        updateRaidHud,
    } = options;
    const corrections = new RaidVisualCorrections({
        THREE,
        actors,
        camera,
        playerRing,
        boss,
        chestMain,
        flashing,
        getPlayer: readPlayer,
        writeFlash,
        durationMs: ROLLBACK_BLEND_MS,
        flashIntensity: BOSS_FLASH_INTENSITY,
    });
    return {
        actors,
        corrections,
        readRoomKey,
        frames: () => onlineViewFrames(options, corrections),
        retireSoul(soul) {
            actors.destroy(soul);
            corrections.removeActorTracks(soul);
            saveRetiredSoul(soul);
        },
        correct(event) {
            releaseRetiredSouls();
            corrections.markVisualCorrection(event);
            resetRaidEffects(event.type === 'reconciled');
            updatePresentation(DT);
            // Reconciliation publishes the HUD in onApplied. Disconnect does not.
            if (event.type === 'prediction-reset') updateRaidHud();
        },
    };
}

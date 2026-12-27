import { updateOnlineBadge } from './raid-online-frames.js';
import { RaidRecoveryCard } from '../ui/online-raid-ui.js';
import { RaidOverlayPreparation } from '../ui/raid-hud.js';
import { waitForGpu } from '../vendor/gamekit/three-kit.js';
import { ArcherLooks } from '../progression/looks.js';
import { loadRaidSession, removeRaidSession, storeRaidSession } from './entry.js';
import { createRaidConnection } from './online-client.js';

function raidStateListener({
    writeOnlineReady,
    updateRaidHud,
    resetInputs,
    enableEmotes,
    loading,
    hideSettings,
    readEmotes,
    leaveRaid,
    abandonDisconnectedRaid,
}) {
    return function onState(status, failed) {
        const ready = status === '온라인';
        writeOnlineReady(ready);
        document.getElementById('raid-mode').textContent = status;
        updateRaidHud();
        if (ready) {
            enableEmotes();
            loading.hidden = true;
            resetInputs();
        } else {
            resetInputs();
            hideSettings();
            readEmotes()?.setConnected(false);
            loading.hidden = false;
            new RaidRecoveryCard(
                loading,
                status,
                failed,
                leaveRaid,
                abandonDisconnectedRaid,
            ).showRaidRecovery();
        }
    };
}

function acceptRaidIdentity({ readLocalId, writeLocalId, readEmotes, destroyEmotes }, id) {
    const localId = readLocalId();
    if (id !== localId) {
        if (localId === 'local') readEmotes()?.assignLocalId(id);
        else destroyEmotes();
    }
    writeLocalId(id);
}

async function prepareOnlineLobby({ focusView, enableEmotes, loading, renderer }, online) {
    const badge = document.getElementById('multiplayer-status');
    online.controller.mountBadge(badge);
    badge.querySelector('details').addEventListener('toggle', (event) => {
        if (!event.target.open && badge.contains(document.activeElement)) focusView();
    });
    // Paint real lobby controls/world before joining; a GPU fence doesn't cover DOM raster.
    enableEmotes();
    updateOnlineBadge(online, performance.now());
    await new RaidOverlayPreparation(loading).prepareRaidOverlay();
    await waitForGpu(renderer);
}

export function createRaidAdmission({
    healthUrl,
    activeRun,
    tier,
    guest,
    identity,
    view,
    makeCheckpoint,
    onConfirmedBoundary,
}) {
    return {
        prepareLobby: (online) => prepareOnlineLobby(view, online),
        open(hooks) {
            const previous = loadRaidSession(activeRun, healthUrl);
            return createRaidConnection({
                healthUrl,
                tier,
                meta: {
                    loadout: activeRun.loadout,
                    look: ArcherLooks.normalize(activeRun.look),
                    guest,
                    freshLoot: activeRun.freshLoot === true,
                },
                resumeCredentials: previous?.ticket ? previous : null,
                previousChannel: previous?.channel ?? activeRun.previousChannel,
                onEmote: (id, bytes) => identity.readEmotes()?.receive(id, bytes),
                onWelcome: (id) => acceptRaidIdentity(identity, id),
                onMissedRound() {
                    // Keep progression; request a fresh seat after the old room closes.
                    removeRaidSession(activeRun.id);
                    location.reload();
                },
                onCredentials: (credentials) => storeRaidSession(activeRun, healthUrl, credentials),
                onCheckpoint: makeCheckpoint,
                onConfirmedBoundary,
                onState: raidStateListener(view),
                ...hooks,
            });
        },
    };
}

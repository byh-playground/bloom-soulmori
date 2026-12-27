import { updateOnlineBadge } from './raid-online-frames.js';
import { RaidRecoveryCard } from '../ui/online-raid-ui.js';
import { RaidOverlayPreparation } from '../ui/raid-hud.js';
import { waitForGpu } from '../vendor/gamekit/three-kit.js';
import { ArcherLooks } from '../progression/looks.js';
import { raidSessions } from './entry.js';
import { createRaidConnection } from './online-client.js';

export class RaidAdmission {
    #ports;
    constructor(ports) {
        this.#ports = ports;
    }
    #onState(status, failed) {
        const {
            writeOnlineReady,
            updateRaidHud,
            resetInputs,
            enableEmotes,
            loading,
            hideSettings,
            readEmotes,
            leaveRaid,
            abandonDisconnectedRaid,
        } = this.#ports.view;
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
    }
    #acceptIdentity(id) {
        const { readLocalId, writeLocalId, readEmotes, destroyEmotes } = this.#ports.identity;
        const localId = readLocalId();
        if (id !== localId) {
            if (localId === 'local') readEmotes()?.assignLocalId(id);
            else destroyEmotes();
        }
        writeLocalId(id);
    }

    async prepareLobby(online) {
        const { focusView, enableEmotes, loading, renderer } = this.#ports.view;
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

    open(hooks) {
        const { healthUrl, activeRun, tier, guest, identity, makeCheckpoint, onConfirmedBoundary } =
            this.#ports;
        const previous = raidSessions.load(activeRun, healthUrl);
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
            onWelcome: (id) => this.#acceptIdentity(id),
            onMissedRound() {
                // Keep progression; request a fresh seat after the old room closes.
                raidSessions.remove(activeRun.id);
                location.reload();
            },
            onCredentials: (credentials) => raidSessions.store(activeRun, healthUrl, credentials),
            onCheckpoint: makeCheckpoint,
            onConfirmedBoundary,
            onState: this.#onState.bind(this),
            ...hooks,
        });
    }
}

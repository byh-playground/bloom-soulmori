import { OnlineNameLabels } from '../ui/online-raid-ui.js';
import { RaidVisualCorrections } from './raid-visual-corrections.js';
import { DUNGEON, DT } from './simulation/rules.js';
import { RAID_RENDER_MIN_HZ } from './render-presentation.js';
import { ROLLBACK_BLEND_MS, BOSS_FLASH_INTENSITY } from './raid-mount-shared.js';
import * as THREE from 'three';

class RaidOnlineViewFrames {
    #options;
    #corrections;
    #nameLabels;
    #paintFinale(now) {
        const { finaleClock, advanceEffects, renderRaid } = this.#options;
        if (finaleClock.started === null) return false;
        // Keep sampling the local camera and effects after the battle ends.
        const delta = Math.max(0, now - finaleClock.lastFrame);
        if (delta > 0) advanceEffects(Math.min(0.5, delta / 1000));
        finaleClock.lastFrame = now;
        renderRaid({ frameTimeMs: now });
        return true;
    }

    constructor(options, corrections) {
        this.#options = options;
        this.#corrections = corrections;
        this.#nameLabels = new OnlineNameLabels(
            options.labels,
            new THREE.Vector3(),
            DUNGEON.rescueRadius,
        );
        this.debug = options.debug && ['localhost', '127.0.0.1'].includes(location.hostname);
        this.minHz = this.debug && options.qaGraphics ? 5 : RAID_RENDER_MIN_HZ;
        this.updateRaidHud = options.updateRaidHud;
        this.getPlayerId = options.readPlayerId;
        this.makeCheckpoint = options.makeCheckpoint;
        this.paintFinale = this.#paintFinale.bind(this);
        this.paintActors = this.#paintActors.bind(this);
    }
    #paintActors(now, viewFrame) {
        const { actors, renderActorFrame, players, readPlayerId, readSoulOwners, camera } =
            this.#options;
        actors.registry.present(viewFrame, () => {
            this.#corrections.present(now, () => {
                renderActorFrame(now, viewFrame);
                this.#nameLabels.syncNames(players, readPlayerId(), readSoulOwners(), camera);
            });
        });
    }
}
export class RaidOnlineView {
    #options;
    #corrections;
    constructor(options) {
        const { actors, camera, playerRing, boss, chestMain, flashing, readPlayer, writeFlash } =
            options;
        this.#options = options;
        this.#corrections = new RaidVisualCorrections({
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
    }
    get actors() {
        return this.#options.actors;
    }
    get corrections() {
        return this.#corrections;
    }
    get readRoomKey() {
        return this.#options.readRoomKey;
    }
    frames() {
        return new RaidOnlineViewFrames(this.#options, this.#corrections);
    }
    retireSoul(soul) {
        this.#options.actors.destroy(soul);
        this.#corrections.removeActorTracks(soul);
        this.#options.saveRetiredSoul(soul);
    }
    correct(event) {
        const { releaseRetiredSouls, resetRaidEffects, updatePresentation, updateRaidHud } =
            this.#options;
        releaseRetiredSouls();
        this.#corrections.markVisualCorrection(event);
        resetRaidEffects(event.type === 'reconciled');
        updatePresentation(DT);
        // Reconciliation publishes the HUD in onApplied. Disconnect does not.
        if (event.type === 'prediction-reset') updateRaidHud();
    }
}
export function createRaidOnlineView(options) {
    return new RaidOnlineView(options);
}

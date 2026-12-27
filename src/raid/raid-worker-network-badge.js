import { MultiplayerController } from '../vendor/gamekit/multiplayer.js';
import { RAID_NETWORK_SETTINGS } from './network-settings.js';

export class WorkerRaidBadge {
    #controller;
    #lastProbe = -Infinity;
    #metrics = null;
    #ready = false;
    #clockNotice;
    #connection;
    constructor(view) {
        const root = document.getElementById('multiplayer-status');
        const controller = new MultiplayerController(RAID_NETWORK_SETTINGS);
        const owner = this;
        this.#controller = controller;
        const clockNotice = document.getElementById('raid-clock-notice');
        this.#clockNotice = clockNotice;
        this.#connection = {
            get connected() {
                return owner.#ready;
            },
            get recovering() {
                return !owner.#ready;
            },
            get epoch() {
                return owner.#metrics?.epoch;
            },
            get confirmedBacklog() {
                return owner.#metrics?.confirmedBacklog ?? 0;
            },
            badgeMetrics: () => owner.#metrics,
        };
        controller.mountBadge(root);
        root.querySelector('details').addEventListener('toggle', (event) => {
            if (!event.target.open && root.contains(document.activeElement))
                view.focus({ preventScroll: true });
        });
    }
    setReady(value) {
        this.#ready = value;
    }
    receive(value) {
        this.#metrics = value;
        if (this.#clockNotice) this.#clockNotice.hidden = value?.authorityClock?.usable !== false;
    }
    draw(now, frame, tick, send) {
        const controller = this.#controller,
            connection = this.#connection,
            ready = this.#ready;
        controller.updateBadge({ now, connection, visible: true, locale: 'ko' });
        if (ready && now - this.#lastProbe >= 250) {
            this.#lastProbe = now;
            send({ type: 'diagnostic' });
        }
        if (ready && frame)
            controller.noteRendered({
                now,
                frame,
                appliedTick: tick,
                elapsedMs: tick * controller.settings.tickMs,
                connection,
            });
    }
    close() {
        if (this.#clockNotice) this.#clockNotice.hidden = true;
        this.#controller.disposeBadge();
    }
}

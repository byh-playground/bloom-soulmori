import { MultiplayerController } from '../vendor/gamekit/multiplayer.js';
import { RAID_NETWORK_SETTINGS } from './network-settings.js';

export function createWorkerRaidBadge(view) {
    const root = document.getElementById('multiplayer-status');
    const controller = new MultiplayerController(RAID_NETWORK_SETTINGS);
    let lastProbe = -Infinity;
    let metrics = null;
    let ready = false;
    const clockNotice = document.getElementById('raid-clock-notice');
    const connection = {
        get connected() {
            return ready;
        },
        get recovering() {
            return !ready;
        },
        get epoch() {
            return metrics?.epoch;
        },
        get confirmedBacklog() {
            return metrics?.confirmedBacklog ?? 0;
        },
        badgeMetrics: () => metrics,
    };
    controller.mountBadge(root);
    root.querySelector('details').addEventListener('toggle', (event) => {
        if (!event.target.open && root.contains(document.activeElement))
            view.focus({ preventScroll: true });
    });
    return {
        setReady(value) {
            ready = value;
        },
        receive(value) {
            metrics = value;
            if (clockNotice) clockNotice.hidden = value?.authorityClock?.usable !== false;
        },
        draw(now, frame, tick, send) {
            controller.updateBadge({ now, connection, visible: true, locale: 'ko' });
            if (ready && now - lastProbe >= 250) {
                lastProbe = now;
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
        },
        close() {
            if (clockNotice) clockNotice.hidden = true;
            controller.disposeBadge();
        },
    };
}

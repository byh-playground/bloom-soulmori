import { createDeadlineScheduler } from '../src/vendor/gamekit/simloop.js';
import { RAID_RESPONSE_HZ } from '../src/raid/network-settings.js';

export const RAID_RELAY_CLOCK = Object.freeze({
    tickMs: 1000 / RAID_RESPONSE_HZ,
    schedule(pulse, tickMs) {
        const scheduler = createDeadlineScheduler({
            getIntervalMs: () => tickMs,
            pulse: (_now, { due }) => pulse(due),
        });
        scheduler.start();
        return scheduler;
    },
    cancel(scheduler) {
        scheduler.stop();
    },
});

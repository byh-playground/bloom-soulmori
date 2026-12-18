import { createRaidRelay } from './relay-core.js';
import { RAID_RELAY_CLOCK } from './relay-clock.js';
import { RtcRelaySocket } from './rtc-relay-socket.js';

// A room owner with already established data channels. Membership and seals use
// the same GameKit room path as the WebSocket owner, not the render or sim clock.
export function createBrowserRaidRelay(options) {
    const room = createRaidRelay(options);
    const deadline = RAID_RELAY_CLOCK.schedule(room.pulse);
    return {
        occupancy: room.occupancy,
        reserve: room.reserve,
        connect(channel, admission) {
            if (channel.readyState !== 'open') throw new Error('Raid relay channel must be open');
            room.connect(new RtcRelaySocket(channel), admission);
        },
        close() {
            deadline.stop();
            room.close();
        },
    };
}

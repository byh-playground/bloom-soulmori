import { createRaidRelay } from './relay-core.js';
import { RAID_RELAY_CLOCK } from './relay-clock.js';
import { RtcRelaySocket } from './rtc-relay-socket.js';

// A room owner with already established data channels. Membership and seals use
// the same GameKit room path as the WebSocket owner, not the render or sim clock.
export function createBrowserRaidRelay({
    groupId,
    epoch = 0,
    permit = () => true,
    ...options
} = {}) {
    let fenced = false;
    const room = createRaidRelay({
        ...options,
        createGroup: (playerId) => ({
            id: groupId ?? (options.uuid ?? (() => crypto.randomUUID()))(),
            epoch,
            // The browser's player seat remains a normal client of the virtual relay.
            hostId: 'relay',
            hostKind: 'server',
            players: [playerId],
        }),
    });
    const deadline = RAID_RELAY_CLOCK.schedule((due) => {
        if (!allowed()) return;
        room.pulse(due);
    });
    function close() {
        if (fenced) return;
        fenced = true;
        deadline.stop();
        room.close();
    }
    function allowed() {
        if (!fenced && !permit()) close();
        return !fenced;
    }
    function connectSocket(socket, admission) {
        if (allowed()) room.connect(socket, admission);
        else socket.close(1012, 'Raid authority fenced');
    }
    return {
        connectSocket,
        occupancy: room.occupancy,
        reserve(options) {
            return allowed() ? room.reserve(options) : null;
        },
        connect(channel, admission) {
            if (channel.readyState !== 'open') throw new Error('Raid relay channel must be open');
            connectSocket(new RtcRelaySocket(channel), admission);
        },
        close,
    };
}

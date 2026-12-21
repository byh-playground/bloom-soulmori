import { createRaidRelay } from './relay-core.js';
import { RAID_RELAY_CLOCK } from './relay-clock.js';
import { RtcRelaySocket } from '../../vendor/gamekit/transport.js';
import { RAID_CHANNELS } from '../network-settings.js';

// A room owner with already established data channels. Membership and seals use
// the same GameKit room path as the WebSocket owner, not the render or sim clock.
export function createBrowserRaidRelay({
    groupId,
    epoch = 0,
    permit = () => true,
    clock = RAID_RELAY_CLOCK,
    ...options
} = {}) {
    let fenced = false;
    let paused = false;
    const room = createRaidRelay({
        ...options,
        clock,
        createGroup: (playerId) => ({
            id: groupId ?? (options.uuid ?? (() => crypto.randomUUID()))(),
            epoch,
            // The browser's player seat remains a normal client of the virtual relay.
            hostId: 'relay',
            hostKind: 'server',
            players: [playerId],
        }),
    });
    const deadline = clock.schedule((due) => {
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
        return !fenced && !paused;
    }
    function connectSocket(socket, admission) {
        if (allowed()) room.connect(socket, admission);
        else socket.close(1012, 'Raid authority fenced');
    }
    return {
        connectSocket,
        seatRequest(packet) {
            if (packet?.type !== 'raid-star-seat' || packet.epoch !== epoch || !allowed())
                return null;
            if (!Number.isSafeInteger(packet.id) || packet.id < 1) return null;
            let value;
            if (packet.kind === 'occupancy') value = room.occupancy();
            else if (packet.kind === 'cancelParty')
                value = room.cancelParty(packet.options.tickets);
            else if (packet.kind === 'reserve' || packet.kind === 'reserveParty')
                value = room.reserve({
                    partySize: packet.kind === 'reserveParty' ? 2 : undefined,
                    emptyBattle: packet.options?.emptyBattle === true,
                    playingOnly: packet.options?.playingOnly === true,
                });
            else return null;
            return { type: 'raid-star-seat-reply', epoch, id: packet.id, value };
        },
        occupancy: room.occupancy,
        cancelReservation(ticket) {
            return allowed() && room.cancelReservation(ticket);
        },
        reserve(options) {
            return allowed() ? room.reserve(options) : null;
        },
        connect(channel, admission) {
            if (channel.readyState !== 'open') throw new Error('Raid relay channel must be open');
            connectSocket(new RtcRelaySocket(channel, RAID_CHANNELS.snapshotBytes), admission);
        },
        pauseForCutover(options) {
            if (!allowed()) return null;
            const cutoff = room.pauseForCutover(options);
            if (!cutoff) return null;
            paused = true;
            deadline.stop();
            return cutoff;
        },
        close,
    };
}

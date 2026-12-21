import { createChannelDirectory } from '../src/vendor/gamekit/game-server.js';

export const raidRoomNames = (tier, count) =>
    Array.from({ length: count }, (_, i) => 'raid-' + tier + '-' + i);

// The directory can wake up independently of a room. Rank actual room state on
// every admission instead of treating a lower-numbered empty room as active.
export function createRaidDirectory({ tier, count, inspect, reserve }) {
    const names = raidRoomNames(tier, count);
    async function assign(options) {
        const rooms = await Promise.all(
            names.map(async (channelId, i) => {
                try {
                    return { channelId, instanceId: String(i), ...(await inspect(channelId)) };
                } catch {
                    return { channelId, instanceId: String(i), unavailable: true };
                }
            }),
        );
        rooms.sort(
            (a, b) => (b.playing || 0) - (a.playing || 0) || (b.occupied || 0) - (a.occupied || 0),
        );
        // GameKit reserves in placement order. The destination verifies capacity
        // and the running battle again, atomically with allocating the ticket.
        const instances = rooms.map((room) => ({
            id: room.instanceId,
            maxChannels: 1,
            open() {},
            reserve(id) {
                if (room.unavailable) throw Error('Channel unavailable');
                return reserve(id, { playingOnly: room.playing > 0 });
            },
            reserveParty(id, partySize) {
                if (room.unavailable) throw Error('Channel unavailable');
                return reserve(id, { playingOnly: room.playing > 0, partySize });
            },
            reserveIfReset(id) {
                return reserve(id, { emptyBattle: true });
            },
            retire: () => false,
        }));
        return createChannelDirectory({ instances, maxChannels: count, placements: rooms }).assign(
            options,
        );
    }

    return {
        assign,
        has: (channelId) => names.includes(channelId),
    };
}

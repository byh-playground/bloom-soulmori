import { createChannelDirectory } from '../src/vendor/gamekit/game-server.js';

// A directory owns one tier's placement policy; room runtimes retain actual capacity.
export class RaidDirectory {
    #names;
    #inspect;
    #reserve;
    constructor({ tier, count, inspect, reserve }) {
        this.#names = RaidDirectory.names(tier, count);
        this.#inspect = inspect;
        this.#reserve = reserve;
    }
    static names(tier, count) {
        return Array.from({ length: count }, (_, index) => 'raid-' + tier + '-' + index);
    }
    has(channelId) {
        return this.#names.includes(channelId);
    }

    async assign(options) {
        const reserve = this.#reserve;
        const rooms = await Promise.all(
            this.#names.map(async (channelId, i) => {
                try {
                    return {
                        channelId,
                        instanceId: String(i),
                        ...(await this.#inspect(channelId)),
                    };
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
            reserveIfReset(id) {
                return reserve(id, { emptyBattle: true });
            },
            retire: () => false,
        }));
        return createChannelDirectory({
            instances,
            maxChannels: this.#names.length,
            placements: rooms,
        }).assign(options);
    }
}

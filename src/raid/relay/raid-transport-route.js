// Transport namespace is part of room identity, not a socket preference.
const STAR_PREFIX = 'rtc-';
const MESH_PREFIX = 'mesh-';

export class RaidTransportRoute {
    // A previously issued browser-room ticket never rotates into a different raid.
    static expiredChannel({ channel }) {
        return RaidTransportRoute.isBrowserRaidChannel(channel) ? undefined : channel;
    }
    static isPrivateRaidChannel(channel, tier) {
        if (typeof channel !== 'string' || !Number.isInteger(tier) || tier < 1 || tier > 6)
            return false;
        const prefix = MESH_PREFIX + 'private-' + tier + '-';
        return (
            channel.startsWith(prefix) &&
            /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(
                channel.slice(prefix.length),
            )
        );
    }
    static raidTransportKind(channel) {
        if (typeof channel !== 'string') return 'wss';
        if (channel.startsWith(STAR_PREFIX)) return 'star';
        if (channel.startsWith(MESH_PREFIX)) return 'mesh';
        return 'wss';
    }
    static isBrowserRaidChannel(channel) {
        return RaidTransportRoute.raidTransportKind(channel) !== 'wss';
    }
    static browserRaidChannel(roomId, mode = 'star') {
        return (mode === 'mesh' ? MESH_PREFIX : STAR_PREFIX) + roomId;
    }
    static raidRoomId(channel) {
        const kind = RaidTransportRoute.raidTransportKind(channel);
        if (kind === 'star') return channel.slice(STAR_PREFIX.length);
        if (kind === 'mesh') return channel.slice(MESH_PREFIX.length);
        return channel;
    }
    // Existing credentials always outrank preference. Never spend a ticket in another namespace.
    static requestedRaidTransport({ channel, ticket, requested }) {
        if (channel && ticket) return RaidTransportRoute.raidTransportKind(channel);
        if (requested === 'wss') return 'wss';
        if (['star', 'prefer', 'preview'].includes(requested)) return 'star';
        return 'mesh';
    }
    static wantsBrowserRaid(options) {
        return RaidTransportRoute.requestedRaidTransport(options) !== 'wss';
    }
}

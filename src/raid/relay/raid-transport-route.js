// Transport namespace is part of room identity, not a socket preference.
const STAR_PREFIX = 'rtc-';
const MESH_PREFIX = 'mesh-';

export function raidTransportKind(channel) {
    if (typeof channel !== 'string') return 'wss';
    if (channel.startsWith(STAR_PREFIX)) return 'star';
    if (channel.startsWith(MESH_PREFIX)) return 'mesh';
    return 'wss';
}

export function isBrowserRaidChannel(channel) {
    return raidTransportKind(channel) !== 'wss';
}

export function browserRaidChannel(roomId, mode = 'star') {
    return (mode === 'mesh' ? MESH_PREFIX : STAR_PREFIX) + roomId;
}

export function raidRoomId(channel) {
    const kind = raidTransportKind(channel);
    if (kind === 'star') return channel.slice(STAR_PREFIX.length);
    if (kind === 'mesh') return channel.slice(MESH_PREFIX.length);
    return channel;
}

// Existing credentials always outrank preference. Never spend a ticket in another namespace.
export function requestedRaidTransport({ channel, ticket, requested }) {
    if (channel && ticket) return raidTransportKind(channel);
    if (requested === 'wss') return 'wss';
    if (['star', 'prefer', 'preview'].includes(requested)) return 'star';
    return 'mesh';
}

export function wantsBrowserRaid(options) {
    return requestedRaidTransport(options) !== 'wss';
}

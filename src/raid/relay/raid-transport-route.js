// The channel name carries its transport namespace for existing ticket retries.
const PREFIX = 'rtc-';

export function isBrowserRaidChannel(channel) {
    return typeof channel === 'string' && channel.startsWith(PREFIX);
}

export function browserRaidChannel(roomId) {
    return PREFIX + roomId;
}

export function raidRoomId(channel) {
    return isBrowserRaidChannel(channel) ? channel.slice(PREFIX.length) : channel;
}

// Existing credentials always outrank preference. Do not spend a ticket in another namespace.
export function wantsBrowserRaid({ channel, ticket, requested }) {
    if (channel && ticket) return isBrowserRaidChannel(channel);
    return ['prefer', 'preview'].includes(requested);
}

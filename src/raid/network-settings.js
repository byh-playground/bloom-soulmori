export const RAID_NETWORK_SETTINGS = Object.freeze({
    protocol: 'soulmori-raid-1',
    tickRate: 20,
    topology: 'star-command',
    profile: 'interpolated',
    capacity: 8,
    inputLimits: Object.freeze({ inputDelayTicks: 0, maxPayloadBytes: 3, maxPlayers: 256 }),
});

export const RAID_CHANNELS = Object.freeze({
    maxChannels: 2,
    reconnectMs: 30000,
    reservationMs: 12000,
    joinTimeoutMs: 18000,
    snapshotBytes: 2 * 1024 * 1024,
});

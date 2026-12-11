export const RAID_NETWORK_SETTINGS = Object.freeze({
    protocol: 'soulmori-raid-2',
    tickRate: 20,
    topology: 'star-command',
    profile: 'interpolated',
    capacity: 8,
    playout: Object.freeze({ maxSteps: 8, budgetMs: 10 }),
    rollback: Object.freeze({
        windowTicks: 7,
        reservationLeadTicks: 5,
        maxHistoryBytes: 8 * 1024 * 1024,
    }),
    inputLimits: Object.freeze({
        inputDelayTicks: 0,
        maxBufferedTicks: 256,
        reservationWindowTicks: 8,
        maxPayloadBytes: 3,
        maxPlayers: 256,
    }),
});

export const RAID_CHANNELS = Object.freeze({
    maxChannels: 2,
    reconnectMs: 30000,
    reservationMs: 12000,
    joinTimeoutMs: 18000,
    snapshotBytes: 2 * 1024 * 1024,
    journalTicks: 240,
});

import { MultiplayerController } from '../vendor/gamekit/multiplayer.js';

// Provisional online profile. The current 60 TPS combat remains unchanged
// until the ms-based simulation and 10/20 TPS comparisons are verified.
export const RAID_NETWORK_SETTINGS = Object.freeze({
    protocol: 'soulmori-raid-1',
    tickRate: 20,
    topology: 'star-command',
    profile: 'interpolated',
    inputLimits: Object.freeze({ inputDelayTicks: 0 }),
});

export function createRaidMultiplayer() {
    return new MultiplayerController(RAID_NETWORK_SETTINGS);
}

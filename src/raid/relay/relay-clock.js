import { createStarRelayClock } from '../../vendor/gamekit/game-server.js';
import { RAID_COMBAT_TPS } from '../network-settings.js';

export const RAID_RELAY_CLOCK = createStarRelayClock({ tickRate: RAID_COMBAT_TPS });

// Reuse the deadline math, but Mesh never binds a provisional-forward callback.
const MESH_SEAL_DEADLINE = createStarRelayClock({
    tickRate: RAID_COMBAT_TPS,
    inputRelayHz: RAID_COMBAT_TPS,
});

export const RAID_MESH_CLOCK = Object.freeze({
    schedule: MESH_SEAL_DEADLINE.schedule,
    createPulse: ({ sealTick }) =>
        MESH_SEAL_DEADLINE.createPulse({ sealTick, forwardInputs: () => {} }),
});

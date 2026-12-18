import { createStarRelayClock } from '../../vendor/gamekit/game-server.js';
import { RAID_COMBAT_TPS } from '../network-settings.js';

export const RAID_RELAY_CLOCK = createStarRelayClock({ tickRate: RAID_COMBAT_TPS });

// Mesh has only an authority seal deadline, no periodic input relay stage.
export const RAID_MESH_CLOCK = createStarRelayClock({
    tickRate: RAID_COMBAT_TPS,
    inputRelayHz: RAID_COMBAT_TPS,
});

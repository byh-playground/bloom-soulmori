import { createStarRelayClock } from '../../vendor/gamekit/game-server.js';
import { RAID_COMBAT_TPS } from '../network-settings.js';

export const RAID_RELAY_CLOCK = createStarRelayClock({ tickRate: RAID_COMBAT_TPS });

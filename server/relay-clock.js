import { createStarRelayClock } from '../src/vendor/gamekit/game-server.js';
import { RAID_COMBAT_TPS } from '../src/raid/network-settings.js';

export const RAID_RELAY_CLOCK = createStarRelayClock({ tickRate: RAID_COMBAT_TPS });

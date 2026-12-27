import { tickTime } from '../../vendor/gamekit/deterministic.js';
import {
    RAID_CHANNELS,
    RAID_COMBAT_TPS,
    RAID_LIMIT_MS,
    RAID_LOOT_GRACE_MS,
} from '../network-settings.js';

export const limitTicks = tickTime({ tickRate: RAID_COMBAT_TPS }).ceilTicks(RAID_LIMIT_MS);

export const roundEndTicks = tickTime({ tickRate: RAID_COMBAT_TPS }).ceilTicks(
    RAID_LIMIT_MS + RAID_LOOT_GRACE_MS,
);

export class RaidSeatPolicy {
    static validPartySize(size) {
        return Number.isInteger(size) && size >= 2 && size <= RAID_CHANNELS.maxPartySize;
    }

    static seatOptions(capacity, now, token) {
        return {
            capacity,
            reconnectMs: RAID_CHANNELS.reconnectMs,
            reservationMs: RAID_CHANNELS.reservationMs,
            now,
            token,
        };
    }
}

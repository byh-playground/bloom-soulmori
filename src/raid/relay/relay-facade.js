import {
    createRegionInputRelay,
    createRegionBatchJournal,
} from '../../vendor/gamekit/multiplayer.js';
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

// Local and Workers adapters spread this facade and override only connect.
export function createRaidRelayFacade(room) {
    return {
        get size() {
            return room.size;
        },
        occupancy: () => room.occupancy(),
        reserve: (options) => room.reserve(options),
        cancelReservation: (ticket) => room.cancelReservation(ticket),
        connect: (socket, admission) => room.connect(socket, admission),
        pulse: (due) => room.pulse(due),
        pauseForCutover: (options) => room.pauseForCutover(options),
        close: () => room.close(),
        stageRecovery: (boundary, epoch, capsule, snapshotHash) =>
            room.stageRecovery(boundary, epoch, capsule, snapshotHash),
    };
}

export function setupRaidCommandJournal(host, callbacks) {
    const relay = createRegionInputRelay({ host, ...callbacks });
    const journal = createRegionBatchJournal({
        group: host.group,
        maxTicks: RAID_CHANNELS.journalTicks,
        maxPackets: RAID_CHANNELS.journalTicks,
        maxBytes: RAID_CHANNELS.snapshotBytes,
    });
    return { relay, journal };
}

export function validRaidPartySize(size) {
    return Number.isInteger(size) && size >= 2 && size <= RAID_CHANNELS.maxPartySize;
}

export function raidSeatOptions(capacity, now, token) {
    return {
        capacity,
        reconnectMs: RAID_CHANNELS.reconnectMs,
        reservationMs: RAID_CHANNELS.reservationMs,
        now,
        token,
    };
}

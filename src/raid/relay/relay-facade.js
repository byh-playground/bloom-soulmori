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

// 공개 방의 마지막 참가자가 퇴장하는 동안 새 WebSocket의 예약이 이미 발급될 수 있다.
// 기존 참가자와 재접속 대기 좌석만 제거해 미사용 예약의 티켓과 만료 시각을 그대로 둔다.
export function releaseRoundSeats(seats, peers) {
    for (const { ticket, connection } of peers.values()) {
        if (seats.disconnect(ticket, connection, { hold: false })) continue;
        // 끊긴 이전 참가자의 대기만 동기적으로 소진한다. 소켓을 연결하거나 새 표를 발급하지 않는다.
        const held = seats.tryResume(ticket);
        if (held.status === 'resumed') seats.disconnect(ticket, held.connection, { hold: false });
    }
}

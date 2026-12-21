import { VERSION } from '../version.js';
import { tickTime } from '../vendor/gamekit/deterministic.js';

// Input byte 3 is a one-shot action id, or zero for a held movement update.
export const RAID_COMMAND_BYTES = 3;
export const RAID_SEQUENCE_STRIDE = 1_000_000_000;
export const RAID_EDGE = Object.freeze({ roll: 1, resonance: 2 });
export const isRaidMoving = (input) => input[0] !== 128 || input[1] !== 128;

export const RAID_COMBAT_TPS = 20;
export const RAID_LIMIT_MS = 10 * 60 * 1000;
export const RAID_LOOT_GRACE_MS = 8_000;
const { ceilTicks } = tickTime({ tickRate: RAID_COMBAT_TPS });
const rollbackWindowTicks = ceilTicks(600);
export const RAID_JOIN_LEAD_TICKS = ceilTicks(100);
export const RAID_SNAPSHOT_INTERVAL_TICKS = ceilTicks(100);

export const RAID_NETWORK_SETTINGS = Object.freeze({
    protocol: 'soulmori-raid-17',
    tickRate: RAID_COMBAT_TPS,
    topology: 'star-command',
    profile: 'interpolated',
    capacity: 30,
    playout: Object.freeze({ maxSteps: 8, budgetMs: 10 }),
    rollback: Object.freeze({
        windowTicks: rollbackWindowTicks,
        reservationLeadTicks: ceilTicks(250),
        primeHeadroomTicks: ceilTicks(300),
        maxHistoryBytes: 8 * 1024 * 1024,
    }),
    inputLimits: Object.freeze({
        inputDelayTicks: 0,
        maxBufferedTicks: ceilTicks(12_800),
        // The last predicted tick can also carry an input; the reservation limit is exclusive.
        reservationWindowTicks: rollbackWindowTicks + 1,
        maxPayloadBytes: RAID_COMMAND_BYTES,
        maxPlayers: 256,
    }),
});

export const RAID_CHANNELS = Object.freeze({
    maxChannels: 2,
    maxPartySize: 20,
    reconnectMs: 30000,
    reservationMs: 12000,
    joinTimeoutMs: 18000,
    snapshotBytes: 2 * 1024 * 1024,
    journalTicks: ceilTicks(12_000),
});
export const RAID_COMPATIBILITY = Object.freeze({
    protocol: RAID_NETWORK_SETTINGS.protocol,
    version: VERSION,
});
export const RAID_VERSION_MISMATCH =
    '게임과 서버 버전이 다릅니다. 업데이트가 끝난 뒤 다시 시도해 주세요.';

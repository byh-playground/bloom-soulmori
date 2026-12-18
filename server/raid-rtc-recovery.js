import { decodeRegionRtcRange } from '../src/vendor/gamekit/multiplayer.js';

const MAX_RANGES = 64;
const MAX_REPORT_BYTES = 48 * 1024;

export function decodeRaidRtcTail(bytes) {
    return decodeRegionRtcRange(bytes);
}

export function parseRaidRtcReport(message) {
    if (!Array.isArray(message.ranges) || message.ranges.length > MAX_RANGES) return null;
    const ranges = [];
    let byteCount = 0;
    for (const range of message.ranges) {
        if (
            !Array.isArray(range?.bytes) ||
            (byteCount += range.bytes.length) > MAX_REPORT_BYTES ||
            range.bytes.length > 16384 ||
            !range.bytes.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)
        )
            return null;
        ranges.push({
            fromTick: range.fromTick,
            toTick: range.toTick,
            bytes: Uint8Array.from(range.bytes),
        });
    }
    return {
        roomId: message.roomId,
        epoch: message.epoch,
        nonce: message.nonce,
        observedNextTick: message.observedNextTick,
        ranges,
    };
}

export function parseRaidRtcMirror(bytes) {
    if (
        !Array.isArray(bytes) ||
        bytes.length === 0 ||
        bytes.length > 15354 ||
        !bytes.every((byte) => Number.isInteger(byte) && byte >= 0 && byte <= 255)
    )
        return null;
    try {
        return decodeRaidRtcTail(Uint8Array.from(bytes));
    } catch {
        return null;
    }
}

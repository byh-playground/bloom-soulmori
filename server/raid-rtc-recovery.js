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
        typeof bytes !== 'string' ||
        bytes.length === 0 ||
        bytes.length > Math.ceil(15354 / 3) * 4 ||
        !/^[A-Za-z0-9+/]+={0,2}$/u.test(bytes)
    )
        return null;
    try {
        return decodeRaidRtcTail(Uint8Array.from(atob(bytes), (value) => value.charCodeAt(0)));
    } catch {
        return null;
    }
}

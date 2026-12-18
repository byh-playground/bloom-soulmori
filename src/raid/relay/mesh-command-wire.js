// Mesh transport only. The GameKit RegionInputHost owns acceptance and ordering.
const FORMAT = 1;
const HEADER_BYTES = 13;
const DIGEST_BYTES = 32;
const PAYLOAD_BYTES = 3;
const MAX_ROWS = 256;
const UINT32_MAX = 0xffff_ffff;

function uint(value, max) {
    if (!Number.isSafeInteger(value) || value < 0 || value > max)
        throw new RangeError('Mesh command wire integer outside range');
    return value;
}

function assertPayload(payload) {
    if (!(payload instanceof Uint8Array) || payload.length !== PAYLOAD_BYTES)
        throw new TypeError('Mesh command payload is not the exact Soulmori input');
}

function varUintLength(value) {
    uint(value, Number.MAX_SAFE_INTEGER);
    let bytes = 1;
    while (value >= 128) {
        value = Math.floor(value / 128);
        bytes += 1;
    }
    return bytes;
}

function writeSequence(bytes, start, sequence) {
    while (sequence >= 128) {
        bytes[start++] = (sequence % 128) + 128;
        sequence = Math.floor(sequence / 128);
    }
    bytes[start++] = sequence;
    return start;
}

function readSequence(bytes, start) {
    let sequence = 0;
    let multiplier = 1;
    for (let at = start; at < Math.min(bytes.length, start + 8); at += 1) {
        const value = bytes[at];
        sequence += (value & 127) * multiplier;
        if (value < 128) {
            uint(sequence, Number.MAX_SAFE_INTEGER);
            if (at + 1 - start !== varUintLength(sequence))
                throw new Error('Non-canonical mesh sequence');
            return { sequence, end: at + 1 };
        }
        multiplier *= 128;
    }
    throw new Error('Incomplete mesh sequence');
}

function checkRefs(rows) {
    if (!Array.isArray(rows) || rows.length > MAX_ROWS) throw new RangeError('Mesh seal rows');
    const seen = new Set();
    for (const { playerIndex, sequence } of rows) {
        uint(playerIndex, 255);
        uint(sequence, Number.MAX_SAFE_INTEGER);
        const key = playerIndex + ':' + sequence;
        if (seen.has(key)) throw new Error('Duplicate mesh reference');
        seen.add(key);
    }
}

function envelope({ epoch, tick, rows }) {
    uint(epoch, UINT32_MAX);
    uint(tick, UINT32_MAX - 1);
    checkRefs(rows);
    const rowsBytes = rows.reduce((size, { sequence }) => size + 1 + varUintLength(sequence), 0);
    const header = new Uint8Array(HEADER_BYTES + rowsBytes);
    const view = new DataView(header.buffer);
    view.setUint8(0, FORMAT);
    view.setUint32(1, epoch);
    view.setUint32(5, tick);
    view.setUint16(9, rows.length);
    view.setUint16(11, rowsBytes);
    let at = HEADER_BYTES;
    for (const { playerIndex, sequence } of rows) {
        header[at++] = playerIndex;
        at = writeSequence(header, at, sequence);
    }
    return header;
}

function readEnvelope(frame, epoch) {
    if (!(frame instanceof Uint8Array) || frame.length < HEADER_BYTES)
        throw new Error('Truncated mesh manifest');
    const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
    if (view.getUint8(0) !== FORMAT || view.getUint32(1) !== epoch)
        throw new Error('Mesh manifest version or epoch mismatch');
    const tick = uint(view.getUint32(5), UINT32_MAX - 1);
    const count = uint(view.getUint16(9), MAX_ROWS);
    const end = HEADER_BYTES + view.getUint16(11);
    if (frame.length !== end + (count ? DIGEST_BYTES : 0))
        throw new Error('Incorrect mesh manifest size');
    const header = frame.subarray(0, end);
    let at = HEADER_BYTES;
    const rows = [];
    for (let i = 0; i < count; i += 1) {
        if (at >= end) throw new Error('Incomplete mesh slot');
        const playerIndex = header[at++];
        const { sequence, end: next } = readSequence(header, at);
        rows.push({ playerIndex, sequence });
        at = next;
    }
    if (at !== end) throw new Error('Trailing mesh references');
    checkRefs(rows);
    return { tick, rows, header, digest: frame.subarray(end) };
}

async function digestFor(header, payloads) {
    if (payloads.length === 0) return new Uint8Array();
    const bytes = new Uint8Array(header.length + payloads.length * PAYLOAD_BYTES);
    bytes.set(header);
    payloads.forEach((payload, i) => {
        assertPayload(payload);
        bytes.set(payload, header.length + i * PAYLOAD_BYTES);
    });
    return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
}

export async function encodeMeshCommandManifest({ epoch, tick, rows }) {
    const header = envelope({ epoch, tick, rows });
    const digest = await digestFor(
        header,
        rows.map(({ payload }) => payload),
    );
    const frame = new Uint8Array(header.length + digest.length);
    frame.set(header);
    frame.set(digest, header.length);
    return frame;
}

export async function reconstructMeshCommandManifest({
    frame,
    epoch,
    getPayload,
    getExactPayloads,
}) {
    const { tick, rows, header, digest } = readEnvelope(frame, epoch);
    const verify = async (payloads) => {
        if (
            !Array.isArray(payloads) ||
            payloads.length !== rows.length ||
            payloads.some((payload) => !payload)
        )
            return false;
        const actual = await digestFor(header, payloads);
        return actual.every((byte, i) => byte === digest[i]);
    };
    let payloads = rows.map(({ playerIndex, sequence }) => getPayload(tick, playerIndex, sequence));
    if (!(await verify(payloads))) {
        payloads = await getExactPayloads(tick);
        if (!(await verify(payloads))) throw new Error('Exact host manifest repair failed');
    }
    return {
        tick,
        commands: rows.map((row, order) => ({
            tick,
            ...row,
            order,
            payload: payloads[order].slice(),
        })),
    };
}

// Single-tick benchmark transport only. The unchanged GameKit host chooses every row.
const HEADER = 7;
const DIGEST = 32;
const FORMAT = 1;
const REF = 5;
const UINT32 = 0xffffffff;

export const commandId = (seat, sequence) => seat + ':' + sequence;

function validHeader({ tick, epoch, count }) {
    if (
        !Number.isInteger(tick) ||
        tick < 0 ||
        tick > 0xffff ||
        !Number.isInteger(epoch) ||
        epoch < 1 ||
        epoch > 0xffff ||
        !Number.isInteger(count) ||
        count < 0 ||
        count > 256
    )
        throw new RangeError('Laboratory seal exceeds the versioned format');
}

function integrityBytes(frame, rows) {
    const bytes = new Uint8Array(frame.length + rows.length * 3);
    bytes.set(frame);
    rows.forEach((row, i) => {
        if (!(row instanceof Uint8Array) || row.length !== 3)
            throw new TypeError('Invalid input payload');
        bytes.set(row, frame.length + i * 3);
    });
    return bytes;
}

export async function encodeMeshSeal({ epoch, tick, rows }) {
    validHeader({ epoch, tick, count: rows.length });
    const frame = new Uint8Array(HEADER + rows.length * REF + (rows.length ? DIGEST : 0));
    const view = new DataView(frame.buffer);
    view.setUint8(0, FORMAT);
    view.setUint16(1, epoch);
    view.setUint16(3, tick);
    view.setUint16(5, rows.length);
    const unique = new Set();
    rows.forEach(({ seat, sequence }, i) => {
        if (
            !Number.isInteger(seat) ||
            seat < 0 ||
            seat > 255 ||
            !Number.isInteger(sequence) ||
            sequence < 0 ||
            sequence > UINT32 ||
            unique.has(commandId(seat, sequence))
        )
            throw new Error('Invalid laboratory command reference');
        unique.add(commandId(seat, sequence));
        view.setUint8(HEADER + i * REF, seat);
        view.setUint32(HEADER + i * REF + 1, sequence);
    });
    const end = HEADER + rows.length * REF;
    if (rows.length)
        frame.set(
            new Uint8Array(
                await crypto.subtle.digest(
                    'SHA-256',
                    integrityBytes(
                        frame.subarray(0, end),
                        rows.map(({ payload }) => payload),
                    ),
                ),
            ),
            end,
        );
    return frame;
}

export function readMeshSeal(bytes, epoch) {
    if (!(bytes instanceof Uint8Array) || bytes.length < HEADER)
        throw new Error('Truncated mesh seal');
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const tick = view.getUint16(3);
    const count = view.getUint16(5);
    validHeader({ epoch, tick, count });
    const end = HEADER + count * REF;
    if (
        view.getUint8(0) !== FORMAT ||
        view.getUint16(1) !== epoch ||
        bytes.length !== end + (count ? DIGEST : 0)
    )
        throw new Error('Invalid seal format or epoch');
    const refs = Array.from({ length: count }, (_, i) => ({
        seat: view.getUint8(HEADER + i * REF),
        sequence: view.getUint32(HEADER + i * REF + 1),
    }));
    if (new Set(refs.map(({ seat, sequence }) => commandId(seat, sequence))).size !== count)
        throw new Error('Duplicate mesh reference');
    return { tick, refs, header: bytes.subarray(0, end), digest: bytes.subarray(end) };
}

export async function rebuildMeshSeal(seal, getPayload, requestExact) {
    const lookup = (lookupPayload) =>
        seal.refs.map(({ seat, sequence }) => lookupPayload(seat, sequence, seal.tick));
    const matches = async (rows) => {
        if (!rows.length) return true;
        if (rows.some((row) => !row)) return false;
        const hash = new Uint8Array(
            await crypto.subtle.digest('SHA-256', integrityBytes(seal.header, rows)),
        );
        return hash.every((byte, i) => byte === seal.digest[i]);
    };
    const local = lookup(getPayload);
    if (await matches(local)) return local;
    // One request to the authenticated host only. Ask for the full range: a hash mismatch
    // may be conflicting bytes received from the correct direct sender, not just a hole.
    const exact = await requestExact(seal.tick);
    if (!Array.isArray(exact) || exact.length !== seal.refs.length || !(await matches(exact)))
        throw new Error('No exact authenticated seal repair');
    return exact;
}

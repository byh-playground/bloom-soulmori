import assert from 'node:assert/strict';
import test from 'node:test';
import {
    encodeMeshCommandManifest,
    reconstructMeshCommandManifest,
} from '../src/vendor/gamekit/multiplayer.js';
import { RAID_COMMAND_BYTES as payloadBytes } from '../src/raid/network-settings.js';

const first = Uint8Array.of(99, 88, 1);
const second = Uint8Array.of(98, 87, 2);
const rows = [
    { playerIndex: 10, sequence: 30_000_000_042, payload: first },
    { playerIndex: 0, sequence: Number.MAX_SAFE_INTEGER, payload: second },
];

test('a mesh manifest retains original order, wide production sequence IDs and wider epochs', async () => {
    const epoch = 65_537;
    const frame = await encodeMeshCommandManifest({ payloadBytes, epoch, tick: 10, rows });
    const result = await reconstructMeshCommandManifest({
        payloadBytes,
        frame,
        epoch,
        getPayload: (tick, index) => {
            assert.equal(tick, 10);
            return index ? first : second;
        },
        getExactPayloads: () => assert.fail('Exact direct bytes should not fetch host repair'),
    });
    assert.deepEqual(
        result.commands,
        rows.map((row, order) => ({ tick: 10, ...row, order })),
    );
    await assert.rejects(
        reconstructMeshCommandManifest({ payloadBytes, frame, epoch: 65_538 }),
        /epoch mismatch/,
    );
});

test('an absent or differing direct payload cannot advance the seal until the exact bytes are recovered', async () => {
    const frame = await encodeMeshCommandManifest({ payloadBytes, epoch: 1, tick: 8, rows });
    const recovery = { frame, epoch: 1, getPayload: () => null };
    const result = await reconstructMeshCommandManifest({
        payloadBytes,
        ...recovery,
        getExactPayloads(tick) {
            assert.equal(tick, 8);
            return [first, second];
        },
    });
    assert.equal(result.commands.length, 2);
    await assert.rejects(
        reconstructMeshCommandManifest({
            payloadBytes,
            ...recovery,
            getExactPayloads: () => [second, first],
        }),
        /repair failed/,
    );
    await assert.rejects(
        encodeMeshCommandManifest({ payloadBytes, epoch: 1, tick: 8, rows: [rows[0], rows[0]] }),
        /duplicate/i,
    );
});

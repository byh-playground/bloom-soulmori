import assert from 'node:assert/strict';
import test from 'node:test';
import { binaryCodec } from '../src/vendor/gamekit/deterministic.js';
import { REGION_SYNC_VERSION } from '../src/vendor/gamekit/multiplayer.js';
import { RaidRamSealMirror } from '../server/raid-ram-seal-mirror.js';

function row(from, epoch = 1) {
    const bytes = binaryCodec.encode([REGION_SYNC_VERSION, 'room', epoch, from, from + 1, []]);
    return Buffer.from(bytes).toString('base64');
}

test('the RAM mirror only retains one contiguous old-epoch prefix and freezes on loss', () => {
    const mirror = new RaidRamSealMirror({ id: 'room', epoch: 1 });
    assert.ok(mirror.append({ epoch: 1, batches: [row(0)] }));
    assert.equal(mirror.append({ epoch: 1, batches: [row(1), row(3)] }), false);
    assert.equal(mirror.append({ epoch: 1, batches: [row(1, 2)] }), false);
    assert.ok(mirror.append({ epoch: 1, batches: [row(1), row(2)] }));
    assert.equal(mirror.freeze(), 3);
    assert.equal(mirror.append({ epoch: 1, batches: [row(3)] }), false);
    assert.equal(mirror.readProvenPrefix(0, 4), null);
    const oldEpoch = mirror.readProvenPrefix(1, 3);
    assert.deepEqual(
        oldEpoch.map((bytes) => Buffer.from(bytes).toString('base64')),
        [row(1), row(2)],
    );
});

test('the RAM mirror cannot produce a prefix for a room with no surviving copy', () => {
    const mirror = new RaidRamSealMirror({ id: 'room', epoch: 1 });
    assert.equal(mirror.freeze(), null);
    assert.equal(mirror.readProvenPrefix(0, 0), null);
});

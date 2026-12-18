import assert from 'node:assert/strict';
import test from 'node:test';
import { encodeMeshSeal, readMeshSeal, rebuildMeshSeal } from '../scripts/fixtures/mesh-seal.mjs';

const epoch = 7;
const tick = 25;
const payload = Uint8Array.of(9, 8, 7);
const rows = [
    { seat: 2, sequence: 394, payload },
    { seat: 1, sequence: 232, payload },
];

test('compact canonical seal preserves host order; exact direct cache needs no repair', async () => {
    const seal = readMeshSeal(await encodeMeshSeal({ epoch, tick, rows }), epoch);
    assert.deepEqual(
        seal.refs.map(({ seat }) => seat),
        [2, 1],
    );
    assert.deepEqual(
        await rebuildMeshSeal(
            seal,
            () => payload,
            () => assert.fail(),
        ),
        [payload, payload],
    );
});

test('missing or conflicting bytes repair only with the exact payload and old epoch is refused', async () => {
    const encoded = await encodeMeshSeal({ epoch, tick, rows });
    assert.throws(() => readMeshSeal(encoded, 8), /epoch/);
    const seal = readMeshSeal(encoded, epoch);
    let repairs = 0;
    assert.deepEqual(
        await rebuildMeshSeal(
            seal,
            (seat) => (seat === 2 ? Uint8Array.of(0, 0, 0) : null),
            (requested) => {
                assert.equal(requested, tick);
                repairs += 1;
                return [payload, payload];
            },
        ),
        [payload, payload],
    );
    assert.equal(repairs, 1);
    await assert.rejects(
        rebuildMeshSeal(
            seal,
            () => null,
            () => [payload, Uint8Array.of(0, 0, 0)],
        ),
        /No exact/,
    );
});

test('empty seal requires neither cache nor repair', async () => {
    const seal = readMeshSeal(await encodeMeshSeal({ epoch, tick, rows: [] }), epoch);
    assert.deepEqual(
        await rebuildMeshSeal(
            seal,
            () => assert.fail(),
            () => assert.fail(),
        ),
        [],
    );
});

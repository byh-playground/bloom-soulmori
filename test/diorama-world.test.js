import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { DioramaWorld } from '../src/raid/diorama-world.js';
import { DioramaRandom } from '../src/raid/diorama-art-math.js';
test('procedural RNG streams never share a cursor', () => {
    const a = new DioramaRandom(5),
        b = new DioramaRandom(5);
    const seq = [a.next(), a.next(), a.next()];
    assert.deepEqual([b.next(), b.next(), b.next()], seq);
});
test('pre-refactor scene snapshots preserve every ordered soil vertex, prop, dust and water attribute', () => {
    for (const [kind, mobile, expected] of [
        ['R2', true, '37e58fd9f85021c141d9e5415c28bd7fffa024f5f19df9215f1bc40d09e19c8d'],
        ['R2', false, '1ad3b6daea0498369458f79875939c8f819aef745caf3dfda01e200952028987'],
        ['R4', true, 'bc61a3e87546d2988a65efb0cb0486f0ae2e890aa24f43a56e776be3d8f1f288'],
        ['R4', false, '22820d143826fa552839affb7321c516218adba7d75a6fa44607b5406dee0920'],
    ]) {
        const scene = DioramaWorld.create(kind, mobile);
        assert.equal(
            createHash('sha256').update(JSON.stringify(scene)).digest('hex'),
            expected,
            kind + ' ' + mobile,
        );
    }
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { RaidCommandSink } from '../src/raid/raid-controls.js';
test('mounted browser command sink supplies detached live admission/flush/dispose ports', () => {
    let subscribed = true;
    const sent = [];
    const sink = new RaidCommandSink(
        {
            subscribe: () => () => {
                subscribed = false;
            },
            sampleInto: (name) => ({ held: name === 'right' }),
        },
        { x: 0, y: 0 },
        {
            active: () => true,
            canResonate: () => false,
            onMovementChange() {},
            playing: () => true,
            sendWorkerInput: (packet) => {
                sent.push(packet);
                return true;
            },
            resetInputs() {},
        },
    );
    const { setAdmission, flush, dispose } = sink;
    assert.equal(flush(), false);
    setAdmission({ generation: 3, ready: true });
    assert.equal(flush(), true);
    assert.deepEqual(
        sent.map((p) => [p.generation, ...p.held]),
        [
            [3, 255, 128, 0],
            [3, 255, 128, 0],
        ],
    );
    dispose();
    assert.equal(subscribed, false);
    assert.equal(flush(), false);
});

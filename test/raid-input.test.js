import assert from 'node:assert/strict';
import test from 'node:test';
import { ActionState } from '../src/vendor/gamekit/input.js';
import { createRaidInput, createRaidWorkerInput } from '../src/raid/raid-input.js';

test('raid movement and dash submit immediately, including input release', () => {
    const actions = new ActionState();
    const joystick = { x: 0, y: 0 };
    const commands = [];
    let active = true;
    const bridge = createRaidInput({
        actions,
        joystick,
        isActive: () => active,
        submit(payload) {
            commands.push(Array.from(payload));
            return true;
        },
        onRejected() {
            assert.fail('Unexpected rejected input');
        },
    });
    try {
        bridge.flush();
        actions.set('right', 'KeyD', true);
        actions.set('right', 'ArrowRight', true);
        actions.releaseSource('KeyD');
        actions.pulse('dash');
        actions.pulse('dash');
        joystick.x = -1;
        bridge.flush();
        bridge.flush();
        joystick.x = 0;
        actions.releaseAll();
        assert.equal(commands.join(';'), '128,128,0;255,128,0;128,128,1;128,128,1;128,128,0');
        active = false;
        actions.set('up', 'KeyW', true);
        actions.pulse('dash');
        assert.equal(commands.length, 5);
    } finally {
        bridge.dispose();
    }
});

test('worker receives same-task movement and action without treating enqueue as acceptance', () => {
    const actions = new ActionState();
    const joystick = { x: 0, y: 0 };
    const packets = [];
    const bridge = createRaidWorkerInput({
        actions,
        joystick,
        isActive: () => true,
        resonanceReady: () => true,
        resetInputs() {
            joystick.x = joystick.y = 0;
            actions.releaseAll();
            actions.consume();
        },
        send({ type, generation, held, edge }) {
            packets.push([type, generation, Array.from(held), edge && Array.from(edge)]);
            return packets.length !== 2;
        },
    });
    bridge.setAdmission({ generation: 1, ready: true });
    actions.set('right', 'KeyD', true);
    actions.pulse('dash');
    assert.deepEqual(packets, [
        ['controls', 1, [128, 128, 0], null],
        ['controls', 1, [255, 128, 0], null],
        ['controls', 1, [255, 128, 0], [128, 128, 1]],
    ]);
    bridge.setAdmission({ generation: 2, ready: false });
    actions.set('right', 'KeyD', true);
    actions.pulse('dash');
    bridge.setAdmission({ generation: 1, ready: true });
    assert.equal(packets.length, 3);
    bridge.setAdmission({ generation: 2, ready: true });
    actions.pulse('dash');
    actions.set('right', 'KeyD', true);
    assert.deepEqual(packets.slice(3), [
        ['controls', 2, [128, 128, 0], null],
        ['controls', 2, [128, 128, 0], [128, 128, 2]],
        ['controls', 2, [255, 128, 0], null],
    ]);
    bridge.dispose();
    actions.pulse('dash');
    assert.equal(packets.length, 6);
});

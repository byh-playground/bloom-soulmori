import assert from 'node:assert/strict';
import test from 'node:test';
import { ActionState } from '../src/vendor/gamekit/input.js';
import { createRaidInput } from '../src/raid/raid-input.js';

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

import test from 'node:test';
import assert from 'node:assert/strict';
import { RaidCameraGesture, RaidTouchStick } from '../src/raid/raid-controls.js';
function input(target, type, properties) {
    const event = Object.assign(new Event(type, { cancelable: true }), properties);
    target.dispatchEvent(event);
}
test('independent touch stick capture, analog clamp, pointer release and two-finger camera zoom retain identity', () => {
    const win = Object.assign(new EventTarget(), { innerWidth: 800, innerHeight: 800 });
    const stick = Object.assign(new EventTarget(), {
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 100 }),
        setPointerCapture(id) {
            this.captured = id;
        },
    });
    const doc = { getElementById: (id) => (assert.equal(id, 'touch-stick'), stick) };
    const oldWindow = Object.getOwnPropertyDescriptor(globalThis, 'window'),
        oldDoc = Object.getOwnPropertyDescriptor(globalThis, 'document');
    Object.defineProperty(globalThis, 'window', { configurable: true, value: win });
    Object.defineProperty(globalThis, 'document', { configurable: true, value: doc });
    try {
        const thumb = { style: {} },
            joy = new RaidTouchStick(thumb),
            moves = [];
        joy.bind(() => moves.push([joy.x, joy.y]));
        input(stick, 'pointerdown', { pointerId: 7, clientX: 100, clientY: 50 });
        assert.equal(stick.captured, 7);
        assert.equal(joy.x, 1);
        input(stick, 'pointermove', { pointerId: 8, clientX: 0, clientY: 50 });
        assert.deepEqual(moves, [[1, 0]]);
        input(stick, 'pointermove', { pointerId: 7, clientX: 50, clientY: 50 });
        input(stick, 'pointercancel', { pointerId: 7 });
        assert.deepEqual(moves, [
            [1, 0],
            [0, 0],
            [0, 0],
        ]);
        assert.equal(thumb.style.transform, 'translate(0px,0px)');
        const view = Object.assign(new EventTarget(), { setPointerCapture() {} }),
            camera = { updateProjectionMatrix() {} },
            renderer = { setSize() {} },
            lens = new RaidCameraGesture({ view, camera, renderer }, 24);
        lens.resizeView();
        assert.equal(camera.top, 24);
        input(view, 'pointerdown', { pointerType: 'touch', pointerId: 1, clientX: 0, clientY: 0 });
        input(view, 'pointerdown', { pointerType: 'touch', pointerId: 2, clientX: 20, clientY: 0 });
        input(view, 'pointermove', { pointerType: 'touch', pointerId: 2, clientX: 40, clientY: 0 });
        assert.equal(camera.top, 12);
        lens.clearPinch();
        input(view, 'pointermove', { pointerType: 'touch', pointerId: 2, clientX: 1, clientY: 0 });
        assert.equal(camera.top, 12);
        input(view, 'wheel', { deltaY: 100 });
        assert.equal(camera.top, 13.5);
    } finally {
        if (oldWindow) Object.defineProperty(globalThis, 'window', oldWindow);
        else delete globalThis.window;
        if (oldDoc) Object.defineProperty(globalThis, 'document', oldDoc);
        else delete globalThis.document;
    }
});

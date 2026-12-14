import assert from 'node:assert/strict';
import test from 'node:test';
import { prepareBossCall } from '../src/ui/raid-boss-hud.js';

test('boss overlay prepaints the live notice in both styles, then restores it', async (t) => {
    const label = { textContent: 'saved message' };
    const variant = { className: 'attack-variant', textContent: 'saved variant' };
    const call = {
        hidden: true,
        className: 'saved style',
        querySelector: (selector) => (selector === 'span' ? label : variant),
    };
    for (const node of [call, variant]) {
        node.classList = {
            toggle(name, enabled) {
                const tokens = new Set(node.className.split(' '));
                if (enabled) tokens.add(name);
                else tokens.delete(name);
                node.className = [...tokens].join(' ');
            },
        };
    }
    call.toggleAttribute = (attr, enabled) => {
        assert.equal(attr, 'hidden');
        call.hidden = enabled;
    };
    const samples = [];
    t.mock.method(globalThis, 'setTimeout', () => 0);
    t.mock.method(globalThis, 'clearTimeout', () => {});
    const originalRaf = globalThis.requestAnimationFrame;
    const originalCancel = globalThis.cancelAnimationFrame;
    globalThis.requestAnimationFrame = (run) =>
        setImmediate(() => {
            samples.push([call.hidden, call.className.includes('danger'), label.textContent]);
            run();
        });
    globalThis.cancelAnimationFrame = clearImmediate;
    try {
        await prepareBossCall({ querySelector: () => call });
        assert.deepEqual(
            samples.map(([hidden, danger]) => [hidden, danger]),
            [
                [false, false],
                [false, false],
                [false, true],
                [false, true],
            ],
        );
        assert.notEqual(samples[0][2], samples[2][2]);
        assert.deepEqual(
            [
                call.hidden,
                call.className,
                variant.className,
                variant.textContent,
                label.textContent,
            ],
            [true, 'saved style', 'attack-variant', 'saved variant', 'saved message'],
        );
    } finally {
        if (originalRaf) globalThis.requestAnimationFrame = originalRaf;
        else delete globalThis.requestAnimationFrame;
        if (originalCancel) globalThis.cancelAnimationFrame = originalCancel;
        else delete globalThis.cancelAnimationFrame;
    }
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { Vector3 } from '../src/vendor/three/three.module.js';
import { PixelMotion } from '../src/raid/actor-pixel-motion.js';
test('actor interpolation reuses its own display vector and snaps on discontinuities', () => {
    const a = new PixelMotion({ Vector3 }, 50, 3),
        b = new PixelMotion({ Vector3 }, 50, 3);
    const p = new Vector3(),
        shown = a.sample(p, 100);
    assert.equal(a.sample(p.set(2, 0, 0), 125), shown);
    assert.equal(shown.x, 1);
    assert.equal(b.sample(p, 125).x, 2);
    assert.equal(a.sample(p, 150).x, 2);
    assert.equal(a.sample(p.set(-20, 0, 0), 170).x, -20);
    assert.equal(a.sample(p.set(-19, 0, 0), 110).x, -19);
    assert.equal(shown.x, -19);
    assert.equal(p.x, -19);
});

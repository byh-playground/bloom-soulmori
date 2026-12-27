import assert from 'node:assert/strict';
import test from 'node:test';
import { ActorTiles, ActorAtlasState } from '../src/raid/actor-pixel-tiles.js';

class Vec {
    set(x, y) {
        this.x = x;
        this.y = y;
        return this;
    }
    copy(v) {
        return this.set(v.x, v.y);
    }
    multiplyScalar(s) {
        return this.set(this.x * s, this.y * s);
    }
    project() {
        return this;
    }
}

function harness(maxTextureSize = 4096) {
    const sizes = [];
    const uniforms = Object.fromEntries(
        ['worldSize', 'outputSize', 'actorRasterSize', 'atlasSize'].map((key) => [
            key,
            { value: new Vec() },
        ]),
    );
    for (const key of ['worldDepth', 'offset', 'worldBlock', 'actorBlock', 'tileSize'])
        uniforms[key] = { value: null };
    const state = new ActorAtlasState();
    state.markInitialized();
    const atlas = new ActorTiles(
        { Vector3: Vec },
        { capabilities: { maxTextureSize } },
        96,
        uniforms,
        { setSize: (...size) => sizes.push(size) },
        2,
        state,
        32,
    );
    const camera = {
        top: 22,
        bottom: -22,
        zoom: 1,
        quaternion: { toArray: () => [0, 0, 0, 1] },
        updateMatrixWorld() {},
    };
    const config = { width: 427, height: 267, outWidth: 1280, outHeight: 800, zoom: 3 };
    const archer = { createSignature: () => [], changed: () => false };
    const actors = Array.from({ length: 33 }, () => ({
        root: { visible: true, position: new Vec().set(0, 0), updateMatrixWorld() {} },
        rig: { visible: true },
    }));
    const prepare = (count) =>
        atlas.prepare(actors.slice(0, count), archer, camera, camera, config, { tickMs: 50 });
    return { prepare, sizes };
}

test('raid actor atlas reserves 32 slots before visible participants arrive', () => {
    const { prepare, sizes } = harness();
    assert.equal(prepare(2), true);
    assert.equal(prepare(7), true);
    assert.equal(prepare(16), true);
    assert.equal(prepare(32), true);
    assert.equal(sizes.length, 1);
    assert.equal(prepare(33), true);
    assert.equal(sizes.length, 2);
});

test('initial reserve cannot make a small roster exceed the device texture limit', () => {
    const { prepare, sizes } = harness(200);
    assert.equal(prepare(2), true);
    assert.ok(sizes[0].every((dimension) => dimension <= 200));
    assert.equal(prepare(20), false);
});

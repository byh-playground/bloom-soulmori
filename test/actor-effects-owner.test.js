import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import * as THREE from '../src/vendor/three/three.module.js';
import { SoulReturn } from '../src/raid/soul-return.js';
import { VolleyVisuals } from '../src/raid/volley-visuals.js';
import { ActorPixelLayer } from '../src/raid/actor-pixel-layer.js';

// Exact presentation baseline from pre-refactor main at 84676a0.
function digest(frames) {
    return createHash('sha256').update(JSON.stringify(frames)).digest('hex');
}
function batchFrame(mesh) {
    return [
        mesh.count,
        mesh.visible,
        Array.from(mesh.instanceMatrix.array.slice(0, mesh.count * 16)),
        Array.from(
            (mesh.instanceColor ?? mesh.geometry.attributes.color).array.slice(
                0,
                mesh.count * (mesh.instanceColor?.itemSize ?? 4),
            ),
        ),
    ];
}
test('soul return preserves every old sampled mesh transform and tint', () => {
    const scene = new THREE.Scene(),
        owner = new SoulReturn(THREE, scene);
    const mesh = scene.getObjectByName('Soul return');
    const origin = new THREE.Vector3(1.3, 0.2, -3.4);
    const sources = Array.from({ length: 5 }, (_, i) => new THREE.Vector3(i * 2, 0.7, i * 2 - 4));
    const frames = [];
    for (const mode of ['fallen', 'wipe', 'rescue'])
        for (const reduced of [false, true]) {
            for (let ms = -40; ms <= 2640; ms += 40) {
                owner.begin();
                owner.draw(origin, sources, ms, mode, reduced);
                owner.end();
                frames.push(batchFrame(mesh));
            }
        }
    assert.equal(
        digest(frames),
        '10dc8ebc53e4794729075195cbd94ff14cc3b7e7e19af2d751159eaa7efc369f',
    );
});
test('all six volley forms preserve mesh transforms and tint across the action clock', () => {
    const frames = [];
    const shots = [0, 1, 2, 3, 4].map((i) => ({
        start: new THREE.Vector3(-i, 0, i + 1),
        point: new THREE.Vector3(3 * i, 0, 4 - i),
        launch: i * 2,
        impact: 16 + i * 3,
    }));
    for (const form of ['bear', 'boar', 'toad', 'wyvern', 'twins', 'storm']) {
        const scene = new THREE.Scene(),
            owner = new VolleyVisuals(THREE, scene, form);
        const mesh = scene.getObjectByName('Raid volley');
        for (const reduced of [false, true])
            for (let t = -1; t <= 29; t += 0.5) {
                owner.draw(shots, t, reduced);
                frames.push(batchFrame(mesh));
            }
    }
    assert.equal(
        digest(frames),
        '3eb0cc04d45fd34a76ab75bf1341ae67f583c09cb45f727d11a74b54b8d77180',
    );
});
test('actor pixel atlas preserves registration, dirty rendering and shader/composite order', () => {
    const rows = [];
    const color = new THREE.Color(0x123456);
    const renderer = {
        capabilities: { maxTextureSize: 4096 },
        info: { autoReset: false, render: { frame: 0 } },
        shadowMap: { autoUpdate: true },
        autoClear: true,
        domElement: {
            addEventListener(type, fn) {
                this[type] = fn;
            },
        },
        getClearAlpha: () => 0.8,
        getClearColor(out) {
            out.copy(color);
        },
        setClearColor(value, alpha) {
            rows.push(['color', value?.isColor ? value.getHex() : value, alpha]);
        },
        setRenderTarget(target) {
            rows.push(['target', target.width, target.height]);
        },
        clear() {
            rows.push(['clear']);
        },
        render(scene, camera) {
            const mesh = scene.children[0];
            const attrs = mesh?.geometry?.attributes;
            rows.push([
                'draw',
                camera.layers.mask,
                mesh?.geometry?.instanceCount,
                attrs?.tileCenter &&
                    Array.from(attrs.tileCenter.array.slice(0, mesh.geometry.instanceCount * 2)),
                attrs?.destination &&
                    Array.from(attrs.destination.array.slice(0, mesh.geometry.instanceCount * 3)),
            ]);
        },
    };
    const layer = new ActorPixelLayer(
        THREE,
        renderer,
        20,
        false,
        { uniforms: {}, shader: 'vec3 gradeDiorama(vec3 c,vec2 uv){return c;}' },
        2,
        8,
    );
    const scene = new THREE.Scene();
    const camera = new THREE.OrthographicCamera(-20, 20, 20, -20, 0.1, 200);
    camera.position.set(29, 30, 29);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    const units = Array.from({ length: 7 }, (_, i) => ({
        root: new THREE.Group(),
        rig: new THREE.Group(),
        isUserSoul: i % 2 === 0,
    }));
    for (let i = 0; i < units.length; i++) {
        units[i].root.position.set(i, 0, i - 2);
        units[i].root.add(units[i].rig);
    }
    let changed = false;
    const archer = {
        createSignature: () => [],
        changed: () => changed,
        render(visible, view, tracked) {
            rows.push([
                'actors',
                visible.map((unit) => units.indexOf(unit)),
                view.layers.mask,
                visible.map((unit) => tracked.get(unit.root).tx),
            ]);
        },
    };
    const config = {
        width: 427,
        height: 267,
        outWidth: 1280,
        outHeight: 800,
        zoom: 3,
        depth: null,
        offset: new THREE.Vector2(),
    };
    const shader = {
        uniforms: {},
        vertexShader: '#include <project_vertex>',
        fragmentShader: 'void main() {}',
    };
    layer.batchExtension.inject(shader);
    rows.push([
        layer.batchExtension.key,
        shader.vertexShader,
        shader.fragmentShader,
        Object.keys(shader.uniforms),
    ]);
    for (let step = 0; step < 9; step++) {
        changed = step === 3;
        if (step === 4) units[2].root.visible = false;
        if (step === 5) units[2].root.visible = true;
        if (step === 6) renderer.domElement.webglcontextrestored();
        if (step === 7) config.zoom = 4;
        if (step === 8) camera.zoom = 1.2;
        rows.push([
            layer.prepare(units, archer, camera, camera, config, { tickMs: 50, time: step * 50 }),
            layer.outputBlock,
        ]);
        layer.render(scene, archer, camera);
        layer.composite();
    }
    rows.push([
        renderer.info.render.frame,
        renderer.autoClear,
        renderer.shadowMap.autoUpdate,
        layer.mode.value,
    ]);
    assert.equal(digest(rows), '4bb166c17f65fb6adcb2d8c26624cd7910f8e1f1c06795c6d42fec7e358c2e55');
});

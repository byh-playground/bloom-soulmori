import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from '../src/vendor/three/three.module.js';
import { createArcherLook } from '../src/raid/archer-looks.js';
import { addArcherProps } from '../src/raid/archer-props.js';
import { createDeathTumble } from '../src/raid/death-tumble.js';
import { createDeathPresentation, resultDelay } from '../src/raid/death-presentation.js';
import { captureRaidRenderPose } from '../src/raid/render-presentation.js';

function archer(look) {
    const root = new THREE.Group(),
        rig = new THREE.Group();
    root.add(rig);
    const geometry = new THREE.BoxGeometry();
    const makePart = (w, h, d) => {
        const part = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial());
        part.scale.set(w, h, d);
        return part;
    };
    const config = { THREE, look, rig, makePart, isUserSoul: false, spiritOpts: {} };
    return { root, rig, ...createArcherLook(config), ...addArcherProps(config) };
}

test('three archer tumbles can rewind without changing the live pose', () => {
    const tumble = createDeathTumble(THREE);
    for (const look of ['feather', 'sprout', 'bunny']) {
        const u = archer(look);
        const pose = () =>
            [u.root, u.rig, ...u.rig.children].map((node) => captureRaidRenderPose({}, node));
        const original = pose();
        const sample = (ms) => {
            tumble.apply(u, ms, new THREE.Vector3(1, 0, 0), false);
            const shown = pose();
            tumble.restore();
            assert.deepEqual(pose(), original);
            return shown;
        };
        const bounce = sample(470);
        assert.notDeepEqual(bounce, original);
        sample(760);
        assert.deepEqual(sample(470), bounce);
    }
});

test('a final fall keeps copied positions from active and fallen souls only for the owner', () => {
    const scene = new THREE.Scene();
    const boss = {
        root: new THREE.Group(),
        torso: new THREE.Group(),
        leftArmPivot: new THREE.Group(),
        rightArmPivot: new THREE.Group(),
    };
    const camera = new THREE.OrthographicCamera();
    const fx = createDeathPresentation(THREE, scene, camera, new THREE.Vector3(29, 30, 29), boss);
    const u = {
        ...archer('bunny'),
        hp: 0,
        participant: { phase: 'eliminated' },
        id: 1,
        deathOrigin: new THREE.Vector3(),
        deathTick: 100,
    };
    const soul = { id: 2, isUserSoul: true, ownerId: 1, hp: 1, root: new THREE.Group() };
    soul.root.position.set(9, 0, 1);
    const fallen = { ...soul, hp: 0, id: 3 };
    const wisp = { soul: fallen, group: new THREE.Group() };
    wisp.group.position.set(-9, 1, 0);
    const sample = (reduced = false) => {
        fx.begin([u], 118, null, 0, reduced);
        const mesh = scene.getObjectByName('Soul return');
        const data = mesh.instanceMatrix.array.slice(0, 16 * mesh.count);
        fx.restore();
        return data;
    };
    fx.fall(u, new THREE.Vector3(1, 0, 0), [soul, fallen, { ...soul, id: 4, ownerId: 9 }], [wisp]);
    const trail = sample();
    assert.ok(trail.length > 0 && trail.every(Number.isFinite));
    fx.fall(u, new THREE.Vector3(1, 0, 0), [soul, fallen], [wisp]);
    assert.deepEqual(sample(), trail);
    soul.root.position.set(0, 0, 0);
    wisp.group.position.set(0, 0, 0);
    assert.deepEqual(sample(), trail);
    assert.equal(sample(true).length, 0);
    assert.ok(!fx.returning.has(u.id));
    assert.equal(resultDelay('eliminated'), 2600);
    assert.equal(resultDelay('timeout'), 1800);
    assert.equal(resultDelay(null), 800);
});

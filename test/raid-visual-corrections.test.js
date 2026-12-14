import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from '../src/vendor/three/three.module.js';
import { RaidVisualCorrections } from '../src/raid/raid-visual-corrections.js';

test('render-time rollback smoothing keeps canonical position, pose and boss flash after drawing', () => {
    const player = { root: new THREE.Group(), rig: new THREE.Group(), hp: 10 };
    const camera = new THREE.PerspectiveCamera();
    const playerRing = new THREE.Group();
    const material = () =>
        new THREE.MeshStandardMaterial({ emissive: 0xffaa22, emissiveIntensity: 0.37 });
    const chestMain = { material: material(), userData: { flashTimer: 0.065 } };
    const boss = { phase2: false, coreMesh: { material: material(), userData: {} } };
    const flashing = new Set([chestMain]);
    const flashReadings = [];
    const correction = new RaidVisualCorrections({
        THREE,
        actors: { forEachFighter: (visit) => visit(player, ['root', 'rig']) },
        camera,
        playerRing,
        boss,
        chestMain,
        flashing,
        getPlayer: () => player,
        writeFlash: (amount) => flashReadings.push(amount),
        durationMs: 100,
        flashIntensity: 0.95,
    });

    correction.present(0, () => {});
    correction.rememberRollbackPositions();
    player.root.position.set(8, 0, 0);
    camera.position.set(8, 0, 0);
    playerRing.position.set(8, 0, 0);
    player.rig.rotation.y = 1.2;
    flashing.clear();
    correction.markVisualCorrection({ type: 'reconciled' });

    const emissive = chestMain.material.emissive.clone();
    correction.present(16, () => {
        assert.equal(player.root.position.x, 0);
        assert.equal(camera.position.x, 0);
        assert.equal(playerRing.position.x, 0);
        assert.ok(Math.abs(player.rig.rotation.y) < 1e-6);
        assert.equal(chestMain.material.emissiveIntensity, 1);
    });
    assert.equal(player.root.position.x, 8);
    assert.equal(camera.position.x, 8);
    assert.equal(playerRing.position.x, 8);
    assert.ok(Math.abs(player.rig.rotation.y - 1.2) < 1e-6);
    assert.equal(chestMain.material.emissiveIntensity, 0.37);
    assert.ok(chestMain.material.emissive.equals(emissive));
    assert.equal(flashReadings.at(-1), 1);

    correction.present(140, () => assert.equal(player.root.position.x, 8));
    assert.equal(flashReadings.at(-1), 0);
});

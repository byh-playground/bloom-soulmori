import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../src/vendor/three/three.module.js';
import { BoarRig } from '../src/raid/boar.js';
import { RaidCombatRules } from '../src/raid/simulation/rules.js';
import { CastVariation } from '../src/raid/simulation/pattern-variants.js';

function batch(boar) {
    return boar.root.children.find((child) => child.isInstancedMesh);
}

test('boar and twin keep their local pose and glow across each phase boundary', () => {
    for (const silver of [false, true]) {
        const boar = BoarRig.createBoar(THREE, silver);
        const mesh = batch(boar);
        const sample = (pose) => {
            boar.animate({ seconds: 2.7, stride: 0.7, ...pose });
            return [mesh.instanceMatrix, mesh.instanceColor].map((a) =>
                a.array.slice(0, mesh.count * a.itemSize),
            );
        };
        const definitions = RaidCombatRules.createCombatRules(silver ? 5 : 2).bossPatterns;
        for (const [kind, def] of Object.entries(definitions)) {
            for (const roll of [0, 1]) {
                const pattern = CastVariation.resolvePattern(def, roll);
                const frame = (phase, t) => sample({ ...pattern, kind, phase, t });
                for (const [from, to] of [
                    [undefined, 'WINDUP'],
                    ['WINDUP', 'ACTIVE'],
                    ['ACTIVE', 'RECOVER'],
                    ['RECOVER', undefined],
                ]) {
                    const before = from ? frame(from, 1) : sample({});
                    const after = to ? frame(to, 0) : sample({});
                    for (const [i, values] of before.entries()) {
                        assert.equal(values.length, after[i].length);
                        assert.ok(
                            values.every((value, j) => Math.abs(value - after[i][j]) < 1e-6),
                            kind + ' ' + from + ' → ' + to,
                        );
                    }
                }
            }
        }
        // A rollback across broken plates must restore both the compacted instances and their tints.
        const charged = { kind: 'LEAP', phase: 'WINDUP', t: 1, armor: 0.6, phase2Amount: 0.5 };
        const hot = sample(charged);
        const bare = sample({ armor: 0, dead: true });
        assert.ok(bare[0].length < hot[0].length);
        assert.deepEqual(sample(charged), hot);
    }
});

test('split hooves stay above the floor and have a planted pair at every stride', () => {
    const boar = BoarRig.createBoar(THREE);
    const mesh = batch(boar);
    const toe = new THREE.Color(0x302433);
    const color = new THREE.Color();
    const matrix = new THREE.Matrix4();
    const toes = [];
    for (let i = 0; i < mesh.count; i++) {
        mesh.getColorAt(i, color);
        if (color.getHex() === toe.getHex()) toes.push(i);
    }
    assert.equal(toes.length, 8);
    for (const kind of ['LEAP', 'SLAM', 'SWEEP']) {
        for (let tick = 0; tick <= 30; tick++) {
            boar.animate({ kind, phase: 'ACTIVE', t: tick / 30, seconds: tick / 30, activeMs: 90 });
            const floor = toes.map((i) => {
                mesh.getMatrixAt(i, matrix);
                const m = matrix.elements;
                return m[13] - (Math.abs(m[1]) + Math.abs(m[5]) + Math.abs(m[9])) / 2;
            });
            assert.ok(floor.every((y) => y >= -1e-6));
            assert.ok(floor.filter((y) => y < 1e-6).length >= 4);
        }
    }
});

test('a short slam starts the hoof descent before launch and lands at contact', () => {
    const { animate, probes } = BoarRig.createBoar(THREE);
    const pattern = CastVariation.resolvePattern(
        RaidCombatRules.createCombatRules(2).bossPatterns.SLAM,
        0,
    );
    const sample = (phase, t) => {
        animate({ ...pattern, kind: 'SLAM', phase, t });
        return probes.armL.getWorldPosition(new THREE.Vector3());
    };
    const raised = sample('WINDUP', 0.55);
    const released = sample('ACTIVE', 0);
    const contact = sample('ACTIVE', 0.38);
    assert.ok(raised.y > released.y && released.y > contact.y);
    assert.ok(raised.distanceTo(released) > released.distanceTo(contact));
    assert.deepEqual(contact, sample('RECOVER', 0));
});

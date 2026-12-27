import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from '../src/vendor/three/three.module.js';
import { BearRig } from '../src/raid/bear.js';
import { RaidCombatRules } from '../src/raid/simulation/rules.js';
import { CastVariation } from '../src/raid/simulation/pattern-variants.js';

const patterns = Object.entries(RaidCombatRules.createCombatRules(1).bossPatterns);

test('bear walk, windup, active and recovery poses meet without snapping any box or light', () => {
    const bear = BearRig.createBear(THREE);
    assert.ok(bear instanceof BearRig);
    const mesh = bear.root.children[0];
    for (const [kind, range] of patterns) {
        for (const stride of [-1, 0, 1]) {
            for (const armor of [0, 1]) {
                const pattern = CastVariation.resolvePattern(range, 0.5);
                const sample = (phase, t) => {
                    bear.animate({
                        ...pattern,
                        seconds: 1.72,
                        stride,
                        armor,
                        kind: phase ? kind : undefined,
                        phase,
                        t,
                    });
                    return [
                        mesh.instanceMatrix.array.slice(0, mesh.count * 16),
                        mesh.instanceColor.array.slice(0, mesh.count * 3),
                    ];
                };
                for (const [from, to] of [
                    [null, 'WINDUP'],
                    ['WINDUP', 'ACTIVE'],
                    ['ACTIVE', 'RECOVER'],
                    ['RECOVER', null],
                ]) {
                    assert.deepEqual(sample(from, 1), sample(to, 0), `${kind} ${from} → ${to}`);
                }
            }
        }
    }
});

test('bear claw and armor motion stays bounded both at 30 TPS and between ticks', () => {
    const bear = BearRig.createBear(THREE);
    assert.ok(bear instanceof BearRig);
    const mesh = bear.root.children[0];
    const current = mesh.instanceMatrix.array;
    const previous = new Float32Array(current.length);
    for (const [kind, range] of patterns) {
        for (const roll of [0, 0.5, 1]) {
            const pattern = CastVariation.resolvePattern(range, roll);
            for (const hz of [30, 240]) {
                let start = 0,
                    peak = 0;
                for (const [phase, duration] of [
                    ['WINDUP', pattern.windupMs],
                    ['ACTIVE', pattern.activeMs],
                    ['RECOVER', pattern.recoveryMs],
                ]) {
                    for (let frame = 0; frame <= Math.ceil((duration * hz) / 1000); frame++) {
                        const elapsed = Math.min(duration, (frame * 1000) / hz);
                        bear.animate({
                            ...pattern,
                            kind,
                            phase,
                            stride: 1,
                            t: elapsed / duration,
                            seconds: (start + elapsed) / 1000,
                        });
                        if (frame > 0) {
                            for (let i = 12; i < mesh.count * 16; i += 16) {
                                peak = Math.max(
                                    peak,
                                    Math.hypot(
                                        current[i] - previous[i],
                                        current[i + 1] - previous[i + 1],
                                        current[i + 2] - previous[i + 2],
                                    ),
                                );
                            }
                        }
                        previous.set(current);
                    }
                    start += duration;
                }
                // No box moves a full paw width per tick. High-resolution
                // samples should shrink proportionally rather than keep a jump.
                assert.ok(peak < 68 / hz, `${kind} roll ${roll} at ${hz}Hz moved ${peak}`);
            }
        }
    }
});

test('slam plants both paws at the damage threshold and holds until recovery', () => {
    const bear = BearRig.createBear(THREE);
    assert.ok(bear instanceof BearRig);
    const claw = new THREE.Vector3();
    const sample = (phase, t) => {
        bear.animate({ kind: 'SLAM', phase, t });
        return [bear.probes.armL, bear.probes.armR].map((node) => node.getWorldPosition(claw).y);
    };
    const raised = sample('WINDUP', 0.54);
    const before = sample('ACTIVE', 0);
    const contact = sample('ACTIVE', 0.38);
    assert.ok(raised.every((y) => y > 5));
    assert.ok(before.every((y) => y > 1.2));
    assert.ok(contact.every((y) => y > 0 && y < 1));
    assert.deepEqual(contact, sample('ACTIVE', 1));
    assert.deepEqual(raised, sample('WINDUP', 0.54));
});

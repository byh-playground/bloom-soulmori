import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from '../src/vendor/three/three.module.js';
import { MotionSamples } from '../src/debug/motion-samples.js';
import { CastVariation } from '../src/raid/simulation/pattern-variants.js';
import { DT, RaidCombatRules } from '../src/raid/simulation/rules.js';

const roster = [
    ['SLAM', 'SWEEP', 'SPIN', 'LEAP', 'BOLT'],
    ['LEAP', 'BOLT', 'SLAM', 'SWEEP'],
    ['SPIN', 'LEAP', 'SLAM', 'BOLT'],
    ['LEAP', 'SWEEP', 'BOLT'],
    ['LEAP', 'BOLT'],
    ['BOLT', 'SPIN', 'LEAP', 'SLAM', 'SWEEP'],
];

for (const [index, kinds] of roster.entries()) {
    const tier = index + 1;
    test('motion lab samples every live attack on tier ' + tier + ' with the raid clock', () => {
        const { bossPatterns } = RaidCombatRules.createCombatRules(tier);
        const fallback = new MotionSamples(THREE, { tier, kind: 'UNKNOWN' });
        assert.equal(fallback.kind, kinds[0]);
        assert.deepEqual(
            fallback.attacks,
            kinds.map((kind) => ({ kind, name: bossPatterns[kind].name })),
        );
        for (const kind of kinds)
            for (const roll of [0, 0.25, 0.5, 0.75, 1]) {
                const pattern = CastVariation.resolvePattern(bossPatterns[kind], roll);
                const samples = new MotionSamples(THREE, { tier, kind, roll });
                const { frames, root } = samples;
                const pose = samples.pose.bind(samples);
                assert.equal(samples.kind, kind);
                assert.equal(frames[0].phase, 'IDLE');
                assert.equal(frames.at(-1).phase, 'IDLE');
                let tick = 1;
                for (const [phase, ms] of [
                    ['WINDUP', pattern.windupMs],
                    ['ACTIVE', pattern.activeMs],
                    ['RECOVER', pattern.recoveryMs],
                ]) {
                    const count = Math.ceil(ms / (1000 * DT));
                    for (let i = 0; i < count; i++, tick++) {
                        const frame = frames[tick];
                        assert.equal(frame.phase, phase);
                        assert.ok(Math.abs(frame.t - (i * DT * 1000) / ms) < 1e-6);
                    }
                }
                assert.equal(tick, frames.length - 1);
                // Probe travel excludes stage placement, leap height and attack rotation.
                for (const [i, frame] of frames.entries()) {
                    assert.ok(frame.valid && frame.parts > 0);
                    const prev = frames[Math.max(0, i - 1)];
                    for (const [label, key] of [
                        ['left', 'armL'],
                        ['right', 'armR'],
                    ]) {
                        const a = new THREE.Vector3().fromArray(frame.probes[key]);
                        const b = new THREE.Vector3().fromArray(prev.probes[key]);
                        assert.ok(Math.abs(a.distanceTo(b) - frame[label]) < 1e-6);
                    }
                }
                const mid = frames.findIndex((f) => f.phase === 'ACTIVE' && f.t >= 0.45);
                pose(mid);
                const first = root.children[0];
                const y = first.position.y;
                if (kind === 'LEAP' && tier !== 2 && tier !== 5) assert.ok(y > 3);
                else assert.equal(y, 0);
                if (kind === 'SWEEP') assert.ok(Math.abs(first.rotation.y) > 1);
                if (tier === 5) {
                    assert.equal(root.children.length, 2);
                    assert.notDeepEqual(frames[mid].probes.head, frames[mid].probes.twinHead);
                }
                const state = first.matrixWorld.clone();
                pose(0);
                assert.equal(first.position.y, 0);
                assert.equal(first.rotation.y, 0);
                pose(mid);
                assert.deepEqual(first.matrixWorld, state);
            }
    });
}

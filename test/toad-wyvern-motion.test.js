import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from '../src/vendor/three/three.module.js';
import { ToadRig } from '../src/raid/toad.js';
import { WyvernRig } from '../src/raid/wyvern.js';
import { RaidCombatRules } from '../src/raid/simulation/rules.js';
import { RAID_RENDER_MIN_HZ } from '../src/raid/render-presentation.js';
import { CastVariation } from '../src/raid/simulation/pattern-variants.js';

// Include every bone and mesh, not just the debug probes. In particular the
// bell, its clapper and the wyvern's wing tips move independently of the hands.
function frame(model, pose) {
    model.animate({ seconds: 2.5, ...pose });
    model.root.updateMatrixWorld(true);
    const values = [];
    model.root.traverse((node) => {
        values.push(...node.matrixWorld.elements, Number(node.visible));
        if (node.material) {
            values.push(...node.material.color.toArray(), Number(node.material.visible));
            if (node.material.emissive) values.push(...node.material.emissive.toArray());
        }
    });
    return values;
}

for (const [name, tier, create] of [
    ['toad', 3, ToadRig.createToad],
    ['wyvern', 4, WyvernRig.createWyvern],
]) {
    test(name + ' matches adjacent attack poses and restores arbitrary presentation seeks', () => {
        const model = create(THREE);
        const idle = frame(model, {});
        for (const [kind, range] of Object.entries(
            RaidCombatRules.createCombatRules(tier).bossPatterns,
        )) {
            for (const roll of [0, 1]) {
                const pose = { ...CastVariation.resolvePattern(range, roll), kind };
                let previous = idle;
                for (const phase of ['WINDUP', 'ACTIVE', 'RECOVER']) {
                    const start = frame(model, { ...pose, phase, t: 0 });
                    assert.ok(
                        start.every((v, i) => Math.abs(v - previous[i]) < 1e-6),
                        kind + ' ' + phase,
                    );
                    previous = frame(model, { ...pose, phase, t: 1 });
                }
                assert.ok(
                    previous.every((v, i) => Math.abs(v - idle[i]) < 1e-6),
                    kind + ' recovery',
                );
                const mid = { ...pose, phase: 'WINDUP', t: 0.57 };
                const before = frame(model, mid);
                frame(model, { ...mid, downAmount: 0.7, phase2: true, flash: 1 });
                assert.deepEqual(
                    frame(model, { ...mid, dead: true, armor: 0 }),
                    frame(model, { dead: true, armor: 0 }),
                );
                assert.deepEqual(frame(model, mid), before);
            }
        }
    });
    test(name + ' paws stay continuous through the shortest attacks and phase change', () => {
        const model = create(THREE);
        for (const [kind, range] of Object.entries(
            RaidCombatRules.createCombatRules(tier).bossPatterns,
        )) {
            const pattern = CastVariation.resolvePattern(range, 0);
            const step = 1000 / RAID_RENDER_MIN_HZ;
            let elapsed = 0;
            model.animate({});
            const paws = [model.probes.armL, model.probes.armR];
            const positions = paws.map((node) => node.getWorldPosition(new THREE.Vector3()));
            for (const [phase, ms] of [
                ['WINDUP', pattern.windupMs],
                ['ACTIVE', pattern.activeMs],
                ['RECOVER', pattern.recoveryMs],
            ]) {
                for (let time = 0; time < ms; time += step) {
                    const pose = { ...pattern, kind, phase, t: time / ms, seconds: elapsed / 1000 };
                    model.animate(pose);
                    for (const [i, paw] of paws.entries()) {
                        const at = paw.getWorldPosition(new THREE.Vector3());
                        assert.ok(
                            at.distanceTo(positions[i]) < 1.5,
                            kind + ' ' + phase + ' paw jump',
                        );
                        positions[i].copy(at);
                    }
                    model.animate({ ...pose, phase2: true });
                    for (const [i, paw] of paws.entries())
                        assert.ok(
                            paw.getWorldPosition(new THREE.Vector3()).distanceTo(positions[i]) <
                                1e-6,
                        );
                    elapsed += step;
                }
            }
        }
    });
}

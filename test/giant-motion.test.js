import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from '../src/vendor/three/three.module.js';
import { BOSS_POSES, RaidCheckpointImage } from '../src/raid/checkpoint.js';
import { GiantRig } from '../src/raid/giant-rig.js';
import { CastVariation } from '../src/raid/simulation/pattern-variants.js';
import { RaidCombatRules } from '../src/raid/simulation/rules.js';

function fixture(form = 'storm') {
    const boss = Object.fromEntries(BOSS_POSES.map((key) => [key, new THREE.Group()]));
    boss.armorChunks = [];
    const geometry = new THREE.BoxGeometry();
    const material = new THREE.MeshBasicMaterial();
    const presentation = {
        makePart(w, h, d) {
            const mesh = new THREE.Mesh(geometry, material);
            mesh.scale.set(w, h, d);
            return mesh;
        },
    };
    const { probes, animate } = new GiantRig(THREE, boss, presentation, form);
    const sample = (pose) => {
        animate(pose);
        boss.root.updateMatrixWorld(true);
        return Object.fromEntries(
            Object.entries(probes).map(([key, node]) => [
                key,
                new THREE.Vector3().setFromMatrixPosition(node.matrixWorld),
            ]),
        );
    };
    return { boss, sample };
}

test('storm pose sampling preserves the root, head, core and hidden legacy rigs', () => {
    for (const form of ['storm', 'bear']) {
        const { boss, sample } = fixture(form);
        boss.root.rotation.y = 1.2;
        boss.root.position.set(2, 4.2, 7);
        assert.equal(boss.armorChunks.length, 5);
        const keys = form === 'storm' ? ['root', 'head', 'coreMesh'] : BOSS_POSES;
        const snapshot = () => keys.map((key) => RaidCheckpointImage.capturePose(boss[key]));
        const before = snapshot();
        const slam = { kind: 'SLAM', phase: 'WINDUP', t: 0.51 };
        const raised = sample(slam);
        sample({ dead: true, seconds: 3.5 });
        sample({ kind: 'BOLT', phase: 'ACTIVE', t: 0.6 });
        assert.deepEqual(sample(slam), raised);
        assert.deepEqual(snapshot(), before);
    }
});

test('all storm attacks meet at phase boundaries and keep the drill and knuckle moving continuously', () => {
    const { sample } = fixture();
    for (const [kind, range] of Object.entries(RaidCombatRules.createCombatRules(6).bossPatterns)) {
        for (const roll of [0, 0.5, 1]) {
            const pattern = CastVariation.resolvePattern(range, roll);
            for (const stride of [-1, 0, 1]) {
                const pose = (phase, t) =>
                    sample({ ...pattern, kind: phase && kind, phase, stride, t });
                let previous = pose(null, 0);
                for (const [phase, ms] of [
                    ['WINDUP', pattern.windupMs],
                    ['ACTIVE', pattern.activeMs],
                    ['RECOVER', pattern.recoveryMs],
                ]) {
                    assert.deepEqual(pose(phase, 0), previous, kind + ' ' + phase);
                    const frames = Math.ceil((ms * 60) / 1000);
                    for (let i = 1; i <= frames; i++) {
                        const current = pose(phase, i / frames);
                        for (const key of ['armL', 'armR']) {
                            const travel = current[key].distanceTo(previous[key]);
                            assert.ok(
                                travel < 1.25,
                                kind + ' ' + phase + ' ' + key + ' moved ' + travel,
                            );
                        }
                        previous = current;
                    }
                }
                assert.deepEqual(previous, pose(null, 0));
            }
        }
    }
});

test('the drill reaches the floor at the 38% slam hit and holds through active', () => {
    const { sample } = fixture();
    const drill = (phase, t) => sample({ kind: 'SLAM', phase, t }).armR;
    assert.ok(drill('WINDUP', 0.51).y > 6);
    assert.ok(drill('ACTIVE', 0).y > 0.8);
    const impact = drill('ACTIVE', 0.38);
    assert.ok(impact.y > 0.3 && impact.y < 0.4);
    assert.deepEqual(drill('ACTIVE', 1), impact);
});

test('storm chase alternates anchored boots without overwriting checkpoint rotation', () => {
    for (const fps of [20, 60, 120]) {
        const { boss, sample } = fixture();
        const speed = RaidCombatRules.createCombatRules(6).bossMoveSpeed * 1.12;
        const steps = [0, 0];
        boss.leftLeg.rotation.x = 0.18;
        let previous = sample({ seconds: 0 });
        for (let i = 1; i <= fps * 2; i++) {
            boss.root.position.z = (speed * i) / fps;
            const frame = sample({ seconds: i / fps });
            for (const [index, key] of ['legL', 'legR'].entries()) {
                const before = previous[key],
                    now = frame[key];
                if (before.y > 0.550001) continue;
                if (now.y > 0.550001) steps[index]++;
                else assert.ok(now.distanceTo(before) < 1e-6);
            }
            assert.equal(boss.leftLeg.rotation.x, 0.18);
            previous = frame;
        }
        assert.ok(Math.min(...steps) > 1 && Math.abs(steps[0] - steps[1]) <= 1);
        boss.root.position.z = -10;
        const landed = sample({ seconds: 1 });
        assert.equal(landed.legL.z, -10);
        assert.equal(landed.legR.z, -10);
        const idle = sample({ seconds: 2 });
        assert.deepEqual(idle.legL, landed.legL);
        assert.deepEqual(idle.legR, landed.legR);
    }
});

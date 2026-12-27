import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../src/vendor/three/three.module.js';
import { OnlineReplicaPorts } from '../src/raid/online-replica.js';
import { BossSweepPresentation } from '../src/raid/raid-sweep-presentation.js';
import { BossVolleyWarnings, BossVolleyLanding } from '../src/raid/raid-volley-ports.js';
import { GroundWarning } from '../src/raid/ground-warning.js';

test('rollback ports and timing keep the actual receiver even as detached SDK callbacks', () => {
    const trace = [];
    class Timing {
        #base = 12;
        resolveReservationTick(value) {
            return this.#base + value;
        }
        resolvePredictionTarget(value) {
            return this.#base - value;
        }
    }
    class Checkpoint {
        #token = 7;
        saveGraph() {
            return { token: this.#token };
        }
        loadGraph(graph) {
            this.#token = graph.token;
            return graph;
        }
        estimateGraphBytes() {
            return this.#token * 4;
        }
        exportConfirmed() {
            return this.#token;
        }
    }
    const membership = new Map([[9, [{ type: 'join' }]]]);
    const owner = new OnlineReplicaPorts({
        timing: new Timing(),
        checkpoint: new Checkpoint(),
        socket: {
            pollEarlyFrames(callback) {
                return callback(Uint8Array.of(1, 2).buffer);
            },
        },
        readInbox: () => ({
            receiveCommands(buffer, accept) {
                return accept([...buffer]);
            },
        }),
        membership,
        onRestore: (graph) => trace.push(['restore', graph.token]),
        onTick: (commands, options) => trace.push(['tick', commands, options]),
        onCorrection: (event) => trace.push(['correction', event.type]),
    });
    const ports = owner.connect(
        { createRollbackReplica: (options) => options },
        { group: { epoch: 4 }, tick: 8, admissions: [] },
        'local',
    );
    const { resolveReservationTick, resolvePredictionTarget, pollAcceptedCommands, onEvent } =
        ports;
    const { saveGraph, loadGraph, estimateGraphBytes, exportConfirmed, step } = ports.adapter;
    assert.equal(resolveReservationTick(5), 17);
    assert.equal(resolvePredictionTarget(5), 7);
    assert.deepEqual(
        pollAcceptedCommands((value) => value),
        [1, 2],
    );
    assert.deepEqual(saveGraph(), { token: 7 });
    loadGraph({ token: 9 });
    assert.equal(estimateGraphBytes(), 36);
    assert.equal(exportConfirmed(), 9);
    step({ tick: 9, commands: ['input'], resimulating: true, predicted: false });
    onEvent({ type: 'ignored' });
    onEvent({ type: 'reconciled' });
    assert.deepEqual(trace, [
        ['restore', 9],
        [
            'tick',
            ['input'],
            { tick: 9, resimulating: true, predicted: false, membership: [{ type: 'join' }] },
        ],
        ['correction', 'reconciled'],
    ]);
});

test('sweep owns pending geometry and projected restore without changing visual vertices', () => {
    const sweepWind = new THREE.Group();
    const windVertices = new Float32Array(54);
    const windGeometry = new THREE.BufferGeometry().setAttribute(
        'position',
        new THREE.BufferAttribute(windVertices, 3),
    );
    const boss = { root: new THREE.Group() };
    boss.root.position.set(4, 0, -7);
    const owner = new BossSweepPresentation({
        boss,
        sweepWind,
        windVertices,
        windGeometry,
        segments: 3,
        sweepHalfAngleRad: 0.4,
    });
    const action = { pattern: { radius: 5 } };
    owner.showSweepWind(action, 0.2, 1.1);
    const first = owner.readProjectedSweep();
    assert.deepEqual(first.position, [4, 0.12, -7]);
    assert.equal(first.middle, (0.2 + 1.1) * 0.5);
    assert.equal(first.halfAngle, Math.abs(1.1 - 0.2) * 0.5 + 0.4);
    owner.submitSweepWind();
    const before = Array.from(windVertices);
    const version = windGeometry.attributes.position.version;
    owner.submitSweepWind();
    assert.equal(windGeometry.attributes.position.version, version);
    owner.applyProjectedSweep(null);
    assert.equal(owner.readProjectedSweep(), null);
    owner.applyProjectedSweep(first);
    owner.submitSweepWind();
    assert.deepEqual(Array.from(windVertices), before);
    assert.equal(windGeometry.attributes.position.version, version + 1);
});

test('volley warning and landing use the action clock without retaining old landing state', () => {
    const scene = new THREE.Scene(),
        raid = { status: 'playing' },
        trace = [];
    const shot = { point: new THREE.Vector3(4, 0, 5), radius: 3, impact: 0.7 };
    const action = {
        kind: 'BOLT',
        phase: 'WINDUP',
        pattern: { windupMs: 400, activeMs: 1000 },
        clock: 1,
        roll: 0.75,
        volley: [shot],
    };
    const warning = new BossVolleyWarnings({
        raid,
        reducedMotion: { matches: false },
        scene,
        drawShots: (shots, t, reduced) => trace.push([shots.length, t, reduced]),
    });
    warning.drawVolley(action, 0.2);
    assert.equal(scene.children.length, 1);
    const disk = scene.children[0];
    assert.equal(disk.visible, true);
    assert.deepEqual(disk.position.toArray(), [4, 0.075, 5]);
    assert.equal(disk.scale.x, 3);
    action.phase = 'ACTIVE';
    warning.drawVolley(action, 0.6);
    warning.drawVolley(action, 0.8);
    assert.equal(disk.visible, false);
    assert.equal(scene.children.length, 1);
    const ground = new GroundWarning(THREE);
    ground.update(action, action.pattern, 500, true, 0.7);
    assert.equal(ground.disk.material.uniforms.reduced.value, true);
    assert.equal(ground.disk.material.uniforms.variant.value, 0.5);
    const landing = new BossVolleyLanding({
        raid,
        impactColor: 1,
        hitBossArea: () => trace.push('hit'),
        spawnBossImpact: () => trace.push('impact'),
        spawnDebris: () => trace.push('debris'),
        triggerShake: () => trace.push('shake'),
    });
    landing.landVolley(action, 0.6, 0.8);
    landing.landVolley(action, 0.8, 1);
    assert.deepEqual(trace.slice(-4), ['hit', 'impact', 'debris', 'shake']);
    assert.equal(action.landed, true);
});

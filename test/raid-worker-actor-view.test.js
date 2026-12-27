import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../src/vendor/three/three.module.js';
import { RaidViewActors } from '../src/raid/actors.js';
import { RaidArcherFactory } from '../src/raid/raid-archer-authority.js';
import { createRaidWorkerActorView } from '../src/raid/raid-worker-actor-view.js';
import { RAID_FRAME_BYTES, RaidFrameCodec } from '../src/raid/raid-worker-frame.js';

function box(w, h, d, color) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial({ color }));
    mesh.scale.set(w, h, d);
    return mesh;
}

test('projected raids paint real archer and dungeon art but never apply stale room poses', () => {
    const scene = new THREE.Scene();
    const actors = new RaidViewActors({ makePart: box, register() {}, unregister() {} });
    const view = createRaidWorkerActorView({ scene, makeBox: box, actors });
    const archer = {
        ...RaidArcherFactory.rig(box, 'feather', false),
        id: 8,
        hp: 100,
        dashRemaining: 0,
        dashDirection: new THREE.Vector3(0, 0, -1),
        participant: { phase: 'alive', rescueProgress: 0, profile: { soulDurationMs: 500 } },
        reviveRemaining: 0,
        dashVisualClock: 0,
        deathTick: -1,
        dash: { durationMs: 400, speed: 5, height: 1 },
        shotCharge: 0,
        attackIntervalMs: 250,
        soulRemaining: 0,
        shotCount: 0,
        recoilAnim: 0,
    };
    const boss = { root: new THREE.Group(), hp: 200 };
    const mob = {
        phase: 'idle',
        age: 0,
        id: 0,
        root: new THREE.Group(),
        warn: new THREE.Group(),
        hp: 59,
    };
    mob.warn.visible = false;
    mob.root.position.set(1, 0.27, -7);
    archer.root.position.set(4, 0.3, 9);
    const room = { roomKey: 37, remaining: 1, reserves: 0, visitFrame: (visit) => visit(mob, 0) };
    const world = {
        units: [archer],
        encounter: { boss, twin: null },
        arrows: [],
        wisps: [],
        dungeon: { dungeon: room },
    };
    const frame = new Uint8Array(RAID_FRAME_BYTES);
    const metadata = {
        roomKey: 37,
        epoch: 3,
        entry: 2,
        trap: false,
        active: true,
        roster: ['boar'],
        archers: [{ id: 8, look: 'feather', soul: false, player: true }],
    };
    view.setScene(metadata);
    RaidFrameCodec.writeRaidWorkerFrame(frame, world, { epoch: 3, tick: 17, confirmedTick: 12 });
    assert.equal(view.readFrame(frame).tick, 17);
    assert.equal(view.archer(8).root.position.x, 4);
    assert.equal(actors.units.length, 2);
    archer.root.position.x = 7;
    view.setScene({ ...metadata, roomKey: 109, epoch: 4 });
    RaidFrameCodec.writeRaidWorkerFrame(frame, world, { epoch: 3, tick: 18, confirmedTick: 13 });
    assert.equal(view.readFrame(frame), null);
    assert.equal(view.archer(8).root.position.x, 4);
    assert.equal(actors.units.length, 1);
    room.roomKey = 109;
    RaidFrameCodec.writeRaidWorkerFrame(frame, world, { epoch: 4, tick: 18, confirmedTick: 13 });
    assert.equal(view.readFrame(frame).roomKey, 109);
    assert.equal(view.archer(8).root.position.x, 7);
    assert.equal(actors.units.length, 2);
});

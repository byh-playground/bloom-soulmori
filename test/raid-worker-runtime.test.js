import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { startLocalRelay } from '../server/local.js';
import { SLOT, RaidLoadout } from '../src/progression/model.js';
import { createSimulationRuntime, RaidWorkerSession } from '../src/raid/raid-worker-runtime.js';
import { RAID_FRAME_BYTES, RAID_POSE, RaidFrameCodec } from '../src/raid/raid-worker-frame.js';

async function waitFor(read, name) {
    for (let i = 0; i < 200; i++) {
        const result = read();
        if (result) return result;
        await delay(15);
    }
    throw Error('Timed out: ' + name);
}

function observedPeer(server, nickname) {
    const events = [];
    const frame = new Uint8Array(RAID_FRAME_BYTES);
    const loadout = Object.fromEntries(Object.keys(SLOT).map((slot) => [slot, null]));
    const owner = createSimulationRuntime(
        {
            emit: (event) => events.push(event),
            emitFrameBoundary: (event) => events.push(event),
            publish(write) {
                write(frame);
                return true;
            },
        },
        {
            dungeonTier: 1,
            launchSeed: 19,
            launchProfile: RaidLoadout.validateRaidLoadout(loadout, 'feather'),
            diagnostic: true,
            record: true,
            connection: {
                tier: 1,
                healthUrl: server.url + '/health',
                meta: { loadout, look: 'feather', guest: { nickname }, freshLoot: true },
            },
        },
    );
    assert.ok(owner instanceof RaidWorkerSession);
    return {
        events,
        frame,
        owner,
        seat: () => events.findLast((e) => e.type === 'seat')?.playerId,
        scene: () => events.findLast((e) => e.type === 'scene'),
        ready: () => {
            const status = events.findLast((e) => e.type === 'status');
            return status?.status === '온라인' && status;
        },
        tick() {
            return RaidFrameCodec.visitRaidWorkerFrame(frame, this.scene()?.epoch, () => {})?.tick;
        },
        open() {
            owner.command({ type: 'open' });
        },
        input(generation, bytes) {
            owner.command({
                type: 'controls',
                generation,
                held: Uint8Array.from(bytes),
                edge: null,
            });
        },
        async capture(tick) {
            const id = String(tick);
            owner.command({ type: 'checkpoint', id, tick });
            return (
                await waitFor(() => events.findLast((e) => e.id === id), 'confirmed checkpoint')
            ).state;
        },
    };
}

test('headless raid session owns real relay, input, checkpoints and epoch-tagged poses', async () => {
    const server = await startLocalRelay({ port: 0 });
    const a = observedPeer(server, 'Authority A');
    const b = observedPeer(server, 'Authority B');
    try {
        a.open();
        const readyA = await waitFor(a.ready, 'first seat');
        b.open();
        const readyB = await waitFor(b.ready, 'late seat');
        a.input(readyA.generation, [255, 128, 0]);
        b.input(readyB.generation, [128, 1, 0]);
        const tick = Math.ceil(Math.max(a.tick(), b.tick()) / 2) * 2 + 20;
        const [first, second] = await Promise.all([a.capture(tick), b.capture(tick)]);
        assert.equal(first.simTick, tick);
        assert.deepEqual(first, second);
        assert.equal(first.players.find((p) => p.id === a.seat()).participant.x, 255);
        assert.equal(first.players.find((p) => p.id === b.seat()).participant.y, 1);
        const scene = a.scene();
        assert.equal(
            RaidFrameCodec.visitRaidWorkerFrame(a.frame, scene.epoch + 1, assert.fail),
            null,
        );
        let archerCount = 0;
        const view = RaidFrameCodec.visitRaidWorkerFrame(
            a.frame,
            scene.epoch,
            (kind, id, visible, pose) => {
                assert.ok(Number.isSafeInteger(id));
                assert.ok(pose.every(Number.isFinite));
                if (kind === RAID_POSE.archer && visible) archerCount++;
            },
        );
        assert.equal(view.roomKey, scene.roomKey);
        assert.ok(archerCount >= 2);
        assert.ok(!a.events.some((e) => e.type === 'join-error' || e.failed));
        assert.equal(a.events.filter((e) => e.type === 'record-start').length, 1);
        assert.equal(a.events.find((e) => e.type === 'record-start').meta.mode, 'online');
        assert.equal(b.events.filter((e) => e.type === 'record-start').length, 0);
        // A hidden renderer still confirms combat; stale/hidden-generation input cannot revive movement.
        a.owner.command({ type: 'visibility', hidden: true });
        a.input(readyA.generation, [1, 1, 0]);
        a.input(readyA.generation - 1, [1, 1, 0]);
        const hiddenTick = tick + 20;
        const [hiddenA, hiddenB] = await Promise.all([
            a.capture(hiddenTick),
            b.capture(hiddenTick),
        ]);
        assert.deepEqual(hiddenA, hiddenB);
        const hiddenPlayer = hiddenA.players.find((p) => p.id === a.seat());
        assert.equal(hiddenPlayer.participant.x, 128);
        assert.equal(hiddenPlayer.participant.y, 128);
        a.owner.command({ type: 'visibility', hidden: false });
    } finally {
        a.owner.close();
        b.owner.close();
        await server.close();
    }
});

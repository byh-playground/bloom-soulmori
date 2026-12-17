import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { startLocalRelay } from '../server/local.js';
import { SLOT, validateRaidLoadout } from '../src/progression/model.js';
import { createSimulationRuntime } from '../src/raid/raid-worker-runtime.js';
import {
    RAID_FRAME_BYTES,
    RAID_POSE,
    visitRaidWorkerFrame,
} from '../src/raid/raid-worker-frame.js';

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
            launchProfile: validateRaidLoadout(loadout, 'feather'),
            diagnostic: true,
            connection: {
                tier: 1,
                healthUrl: server.url + '/health',
                meta: { loadout, look: 'feather', guest: { nickname }, freshLoot: true },
            },
        },
    );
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
            return visitRaidWorkerFrame(frame, this.scene()?.epoch, () => {})?.tick;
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
        async captureWindow(from) {
            const id = String(from);
            owner.command({ type: 'checkpoint-window', id, from, limit: 8 });
            return (
                await waitFor(() => events.findLast((e) => e.id === id), 'confirmed checkpoints')
            ).samples;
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
        const [aPoints, bPoints] = await Promise.all([
            a.captureWindow(tick),
            b.captureWindow(tick),
        ]);
        const bByTick = new Map(bPoints.map((point) => [point.simTick, point]));
        const common = aPoints.filter((point) => bByTick.has(point.simTick));
        assert.ok(common.length >= 2, 'both peers must expose common retained boundaries');
        for (const first of common) {
            assert.ok(first.simTick >= tick);
            assert.deepEqual(first, bByTick.get(first.simTick));
            assert.equal(first.players.find((p) => p.id === a.seat()).participant.x, 255);
            assert.equal(first.players.find((p) => p.id === b.seat()).participant.y, 1);
        }
        const scene = a.scene();
        assert.equal(visitRaidWorkerFrame(a.frame, scene.epoch + 1, assert.fail), null);
        let archerCount = 0;
        const view = visitRaidWorkerFrame(a.frame, scene.epoch, (kind, id, visible, pose) => {
            assert.ok(Number.isSafeInteger(id));
            assert.ok(pose.every(Number.isFinite));
            if (kind === RAID_POSE.archer && visible) archerCount++;
        });
        assert.equal(view.roomKey, scene.roomKey);
        assert.ok(archerCount >= 2);
        assert.ok(!a.events.some((e) => e.type === 'join-error' || e.failed));
        for (const { owner, events } of [a, b]) {
            owner.command({ type: 'diagnostic', id: 'seal-drain' });
            const { sealDrain } = events.findLast((event) => event.id === 'seal-drain');
            assert.ok(sealDrain.queued > 0, 'socket confirmation must wake the real worker pump');
            assert.equal(sealDrain.remaining, 0);
            assert.ok(Number.isFinite(sealDrain.elapsedMs));
        }
    } finally {
        a.owner.close();
        b.owner.close();
        await server.close();
    }
});

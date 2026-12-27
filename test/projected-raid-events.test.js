import test from 'node:test';
import assert from 'node:assert/strict';
import {
    ProjectedRaidState,
    ProjectedEventConsumer,
    ProjectedWorkerPainting,
} from '../src/raid/projected-raid-events.js';

test('projected worker delivers confirmed feedback on the matching epoch, not on stale or future frames', () => {
    const state = new ProjectedRaidState();
    const trace = [];
    const clock = {
        simTick: 0,
        seek(tick) {
            this.simTick = tick;
            trace.push(['clock', tick]);
        },
    };
    let sample;
    const stage = {
        clock,
        actorView: {
            setScene: () => true,
            readFrame() {
                return sample;
            },
            interpolate(now) {
                trace.push(['interpolate', now]);
                return now;
            },
            setLocalActor(id) {
                trace.push(['local', id]);
            },
        },
        bossView: { reset: () => trace.push(['boss-reset']) },
        painting: {
            draw(now, dt) {
                trace.push(['draw', now, dt]);
            },
            clearRoomEffects() {
                trace.push(['clear-room']);
            },
            setSeat(id) {
                trace.push(['seat', id]);
            },
        },
        hud: {
            update(event) {
                trace.push(['hud', event.epoch]);
            },
        },
    };
    const consumer = new ProjectedEventConsumer(
        {
            options: { onlineConfig: {} },
            state,
            stage,
            foundation: {},
            controls: {},
            result: {},
            emotes: {
                destroyEmotes() {
                    trace.push(['emotes-destroy']);
                },
            },
            badge: {},
        },
        {
            receive(event) {
                trace.push(['receive', event.kind, event.tick]);
            },
        },
    );
    const frameQueue = new Map();
    let nextId = 0;
    const previousRaf = globalThis.requestAnimationFrame,
        previousCancel = globalThis.cancelAnimationFrame;
    globalThis.requestAnimationFrame = (fn) => {
        const id = ++nextId;
        frameQueue.set(id, fn);
        return id;
    };
    globalThis.cancelAnimationFrame = (id) => frameQueue.delete(id);
    function frame(now, next) {
        sample = next;
        assert.equal(frameQueue.size, 1);
        const [id, callback] = frameQueue.entries().next().value;
        frameQueue.delete(id);
        callback(now);
    }
    try {
        const host = {
            readFrame(fn) {
                fn(new Uint8Array());
            },
            send(message) {
                trace.push(['send', message]);
            },
        };
        const badge = {
            draw(now, frame, tick) {
                trace.push(['badge', now, frame, tick]);
            },
        };
        const owner = new ProjectedWorkerPainting(host, stage, state, badge, (event) =>
            trace.push(['emit', event.kind, event.tick]),
        );
        owner.start();
        consumer.receive({ type: 'scene', epoch: 1, roomKey: 'a' });
        consumer.receive({ type: 'seat', playerId: 3 });
        consumer.receive({ type: 'hud', epoch: 0, state: { player: { id: 2 } } });
        consumer.receive({ type: 'hud', epoch: 1, state: { player: { id: 3 } } });
        consumer.receive({ type: 'fx', kind: 'fall', epoch: 1, tick: 3 });
        consumer.receive({ type: 'fx', kind: 'audio', epoch: 1, tick: 2 });
        frame(20, { tick: 2, confirmedTick: 1 });
        frame(40, { tick: 3, confirmedTick: 2 });
        consumer.receive({ type: 'fx', kind: 'rescue', epoch: 1, tick: 8 });
        consumer.receive({ type: 'scene', epoch: 2, roomKey: 'b' });
        consumer.receive({ type: 'fx', kind: 'fall', epoch: 2, tick: 7 });
        frame(60, null);
        frame(80, { tick: 7, confirmedTick: 6 });
        state.close();
        owner.stop();
        assert.deepEqual(
            trace.filter((r) => r[0] === 'emit'),
            [
                ['emit', 'fall', 3],
                ['emit', 'fall', 7],
            ],
        );
        assert.deepEqual(
            trace.filter((r) => r[0] === 'receive'),
            [['receive', 'audio', 2]],
        );
        assert.deepEqual(
            trace.filter((r) => r[0] === 'hud'),
            [['hud', 1]],
        );
        assert.deepEqual(
            trace.filter((r) => r[0] === 'local'),
            [['local', 3]],
        );
        assert.equal(state.confirmedTick, 6);
        assert.equal(state.playerId, 3);
        assert.equal(state.drawCount, 4);
        assert.equal(frameQueue.size, 0);
        assert.equal(state.close(), false);
    } finally {
        globalThis.requestAnimationFrame = previousRaf;
        globalThis.cancelAnimationFrame = previousCancel;
    }
});

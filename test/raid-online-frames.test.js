import test from 'node:test';
import assert from 'node:assert/strict';
import { createRaidPresentationFeed } from '../src/raid/raid-online-frames.js';

test('presentation feed discards backlog, resets rooms, and preserves the pose cache on rollback', () => {
    let room = 'mob-room';
    let stamp = 10;
    let resets = 0;
    let correctionResets = 0;
    let publications = 0;
    const actors = {
        registry: { reset: () => ++resets },
        capture: () => [stamp++],
    };
    const visuals = { resetVisualCorrections: () => ++correctionResets };
    const online = {
        tick: 10,
        ready: true,
        connection: { confirmedBacklog: 0 },
        controller: {
            settings: { tickMs: 50 },
            createPresentation: () => [],
            capturePresentation(stream, sampled) {
                stream.push(sampled);
            },
            readPresentation: (stream) => stream.at(-1),
        },
    };
    const feed = createRaidPresentationFeed(actors, visuals, () => room);
    feed.reset(online);
    assert.deepEqual(feed.read(online, 0), {
        revision: 2,
        sequence: 0,
        mode: 'reset',
        timeMs: 500,
        entities: [10],
    });
    assert.equal(resets, 1);
    assert.equal(correctionResets, 1);

    online.tick = 11;
    online.ready = false;
    online.connection.confirmedBacklog = 7;
    feed.applied(online, 100, () => ++publications);
    assert.equal(feed.read(online, 100).timeMs, 500);
    assert.equal(publications, 0);

    online.ready = true;
    const animateCharge = [];
    const publishHud = (animate) => animateCharge.push(animate);
    feed.applied(online, 110, publishHud);
    assert.deepEqual(animateCharge, [true]);
    assert.equal(feed.read(online, 110).mode, 'continuous');

    feed.correct('reconciled');
    feed.applied(online, 120, publishHud);
    assert.deepEqual(animateCharge, [true, false]);
    assert.equal(feed.read(online, 120).mode, 'reset');
    assert.equal(feed.read(online, 120).revision, 3);
    assert.equal(resets, 1);

    room = 'boss-room';
    feed.applied(online, 130, publishHud);
    assert.equal(feed.read(online, 130).revision, 4);
    assert.equal(feed.read(online, 130).sequence, 0);
    assert.equal(resets, 2);
    assert.equal(correctionResets, 2);
});

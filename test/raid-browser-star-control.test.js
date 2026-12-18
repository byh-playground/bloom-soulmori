import assert from 'node:assert/strict';
import test from 'node:test';
import { RaidBrowserStarControl } from '../server/raid-browser-star-control.js';

function create() {
    const sockets = new Map([
        ['host', {}],
        ['guest', {}],
    ]);
    const sent = [];
    const assignments = [];
    const room = new RaidBrowserStarControl({
        clock: () => 0,
        makeToken: () => 'nonce',
        leaseMs: 800,
        readSeat: (s) => Array.from(sockets).find(([, socket]) => socket === s)?.[0],
        socketForSeat: (id) => sockets.get(id),
        send(socket, packet) {
            sent.push({ socket, packet });
            return true;
        },
        onAssignment: (next) => assignments.push(next),
    });
    return { room, host: sockets.get('host'), guest: sockets.get('guest'), sent, assignments };
}

test('authenticated browser room authority does not spin up a second WSS reducer', async () => {
    const { room, host, guest, sent, assignments } = create();
    assert.ok(room.offer(host, 'room-1'));
    const offer = sent[0].packet;
    assert.equal(room.receive(guest, { ...offer, type: 'raid-star-ready' }), false);
    assert.ok(room.receive(host, { ...offer, type: 'raid-star-ready' }));
    assert.equal(assignments[0].host, 'host');
    assert.equal(room.markServerStarted(0), false);
    assert.equal(room.request('reserve'), null);
    assert.ok(room.receive(host, { type: 'raid-star-started', epoch: offer.epoch }));
    const reservation = room.request('reserve', { playingOnly: true });
    const seat = sent.at(-1).packet;
    const reply = {
        ...seat,
        type: 'raid-star-seat-reply',
        value: { ticket: 'guest-seat', expiresAt: 100 },
    };
    assert.equal(room.receive(guest, reply), false);
    assert.ok(room.receive(host, reply));
    assert.deepEqual(await reservation, reply.value);
    assert.ok(room.disconnect(host));
    assert.equal(room.fallbackBeforeStart(), null);
    assert.equal(room.request('reserve'), null);
});

test('owner disconnect before visible admission can return to WSS with a fresh epoch', () => {
    const { room, host, sent, assignments } = create();
    assert.ok(room.offer(host, 'room-1'));
    const offer = sent[0].packet;
    assert.ok(room.receive(host, { ...offer, type: 'raid-star-ready' }));
    assert.ok(room.disconnect(host));
    assert.equal(room.fallbackBeforeStart(), offer.epoch + 1);
    assert.equal(assignments.at(-1).host, null);
    assert.ok(room.markServerStarted(offer.epoch + 1));
});

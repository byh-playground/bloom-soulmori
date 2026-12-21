import assert from 'node:assert/strict';
import test from 'node:test';
import { createMeshIdentity } from '../src/vendor/gamekit/game-server.js';

function setup() {
    const sockets = new Map(['owner', 'one', 'two'].map((seat) => [seat, {}]));
    const roomId = 'private-mesh-a';
    let current = { socket: sockets.get('owner'), roomId, epoch: 7 };
    const delivery = [];
    const authSeat = (socket) => [...sockets].find(([, bound]) => bound === socket)?.[0];
    const identity = createMeshIdentity({
        signalType: 'raid-mesh-signal',
        authority: () => current,
        roomId,
        authSeat,
        socketForSeat: (seat) => sockets.get(seat),
        send: (socket, packet) => {
            delivery.push({ socket, packet });
            return true;
        },
    });
    const bind = (seat, index, overrides = {}, socket = sockets.get('owner')) =>
        identity.bind(socket, {
            roomId,
            epoch: 7,
            binding: {
                controlSeat: seat,
                playerId: 'player-' + seat,
                connection: 1,
                activeAt: 0,
                index,
                ...overrides,
            },
        });
    const offer = {
        roomId,
        epoch: 7,
        to: 'two',
        fromConnection: 1,
        toConnection: 1,
        message: { type: 'offer' },
    };
    return {
        sockets,
        identity,
        offer,
        delivery,
        bind,
        changeOwner: (value) => {
            current = value;
        },
    };
}

test('only the confirmation owner can bind active authenticated seats to unique simulation slots', () => {
    const { sockets, bind, identity } = setup();
    assert.equal(bind('one', 1, {}, sockets.get('one')), false);
    assert.equal(bind('missing', 3), false);
    assert.equal(bind('one', 1), true);
    assert.equal(bind('two', 1), false);
    assert.equal(bind('two', 2, { playerId: 'player-one' }), false);
    assert.equal(bind('two', 2), true);
    assert.deepEqual(
        identity.snapshot().map(({ index }) => index),
        [1, 2],
    );
});

test('RTC control derives the sender and routes only exact room epoch/current authenticated generation', () => {
    const { sockets, bind, identity, offer, delivery, changeOwner } = setup();
    bind('one', 1);
    bind('two', 2);
    assert.equal(identity.signal({}, offer), false);
    assert.equal(
        identity.signal(sockets.get('one'), { ...offer, roomId: 'private-mesh-b' }),
        false,
    );
    assert.equal(identity.signal(sockets.get('one'), { ...offer, epoch: 8 }), false);
    assert.equal(identity.signal(sockets.get('one'), { ...offer, from: 'owner' }), true);
    assert.equal(delivery[0].packet.from, 'one');
    const oldSocket = sockets.get('two');
    sockets.set('two', {});
    assert.equal(bind('two', 2, { connection: 2 }), true);
    assert.equal(identity.signal(sockets.get('one'), offer), false);
    assert.equal(identity.signal(sockets.get('one'), { ...offer, toConnection: 2 }), true);
    assert.equal(identity.signal(oldSocket, { ...offer, fromConnection: 2, to: 'one' }), false);
    changeOwner({ socket: sockets.get('owner'), roomId: offer.roomId, epoch: 8 });
    assert.deepEqual(identity.snapshot(), []);
    assert.equal(identity.signal(sockets.get('one'), offer), false);
});

test('retired seat keeps its ABI index and admits no old generation signals', () => {
    const { sockets, bind, identity, offer } = setup();
    assert.equal(bind('one', 1), true);
    assert.equal(bind('two', 2), true);
    assert.equal(identity.unbind(sockets.get('two'), 1), true);
    assert.deepEqual(
        identity.snapshot().map(({ index }) => index),
        [1],
    );
    assert.equal(identity.signal(sockets.get('one'), offer), false);
    assert.equal(bind('two', 2), false);
    assert.equal(bind('two', 3, { connection: 2 }), false);
    assert.equal(bind('two', 2, { connection: 2 }), true);
    assert.equal(identity.signal(sockets.get('one'), { ...offer, toConnection: 2 }), true);
});

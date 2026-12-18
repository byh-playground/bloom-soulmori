import assert from 'node:assert/strict';
import test from 'node:test';
import { createRaidStarSignalRouter } from '../server/raid-star-signal.js';

test('authenticated star signaling rejects mesh, spoofed, and fenced routes', () => {
    const sockets = new Map([
        ['host', {}],
        ['guest', {}],
        ['other', {}],
    ]);
    const outbound = [];
    let epoch = 3;
    const route = createRaidStarSignalRouter({
        owner: () => ({ epoch, host: 'host' }),
        seatForSocket: (socket) => Array.from(sockets).find(([, s]) => s === socket)?.[0],
        socketForSeat: (id) => sockets.get(id),
        send(socket, message) {
            outbound.push({ socket, message });
            return true;
        },
    });
    const signal = (type, to, from = 'host') => ({ epoch, to, from, message: { type } });
    assert.ok(route(sockets.get('guest'), signal('offer', 'host')));
    assert.equal(outbound[0].message.from, 'guest');
    assert.equal(outbound[0].socket, sockets.get('host'));
    assert.equal(route(sockets.get('guest'), signal('ice', 'other')), false);
    assert.equal(route(sockets.get('host'), signal('offer', 'guest')), false);
    assert.equal(route({}, signal('offer', 'host')), false);
    assert.ok(route(sockets.get('host'), signal('answer', 'guest')));
    const delayed = signal('ice', 'host');
    epoch++;
    assert.equal(route(sockets.get('guest'), delayed), false);
    assert.equal(outbound.length, 2);
});

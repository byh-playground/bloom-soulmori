import assert from 'node:assert/strict';
import test from 'node:test';
import { RaidBrowserReservations } from '../server/raid-browser-reservations.js';

test('browser reservations come only from the authenticated owner of the requested epoch', async () => {
    const socket = {};
    const status = { socket, epoch: 2 };
    let outgoing;
    const broker = new RaidBrowserReservations({
        readOwner: () => status,
        send(to, message) {
            assert.equal(to, socket);
            outgoing = message;
            return true;
        },
    });
    const granted = broker.request('reserve', { playingOnly: true });
    assert.deepEqual(outgoing.options, { playingOnly: true });
    const grant = { id: outgoing.id, epoch: 2, value: { ticket: 'ticket', expiresAt: 100 } };
    assert.equal(broker.receive({}, grant), false);
    assert.equal(broker.receive(socket, { ...grant, value: { ticket: '' } }), false);
    assert.ok(broker.receive(socket, grant));
    assert.deepEqual(await granted, grant.value);
    const abandoned = broker.request('reserve');
    const evidence = { ...grant, id: outgoing.id };
    status.epoch++;
    assert.equal(broker.receive(socket, evidence), false);
    const reason = assert.rejects(abandoned, /fenced/u);
    broker.fence();
    await reason;
});

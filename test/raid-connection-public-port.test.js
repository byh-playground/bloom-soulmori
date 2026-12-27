import assert from 'node:assert/strict';
import test from 'node:test';
import { createRaidConnection } from '../src/raid/online-client.js';
import { RaidConnectionPublicPort } from '../src/raid/raid-connection-public-port.js';

test('public connection port preserves enumerable fields and live detached accessors', () => {
    let tick = 7;
    const submit = () => 3;
    const controller = {};
    const connection = {};
    const port = new RaidConnectionPublicPort({
        controller,
        connection,
        ready: () => true,
        tick: () => tick,
        confirmedTick: () => tick - 1,
        playerId: () => 'one',
        lastClose: () => null,
        submit,
    });
    assert.deepEqual(Object.keys(port), [
        'controller',
        'connection',
        'ready',
        'tick',
        'confirmedTick',
        'playerId',
        'lastClose',
        'submit',
    ]);
    assert.equal(port.submit, submit);
    assert.equal(port.tick, 7);
    tick = 9;
    assert.equal(port.tick, 9);
    assert.equal(port.confirmedTick, 8);
    assert.equal(port.controller, controller);
    assert.equal(port.connection, connection);
    assert.equal(typeof createRaidConnection, 'function');
});

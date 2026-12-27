import assert from 'node:assert/strict';
import test from 'node:test';
import { RaidConnection } from '../src/raid/online-client.js';

const keys = [
    'controller',
    'connection',
    'ready',
    'tick',
    'confirmedTick',
    'playerId',
    'lastClose',
    'suspend',
    'connect',
    'submit',
    'sendEmote',
    'advance',
    'saveConfirmed',
    'finish',
    'close',
];

test('the connection owner itself preserves the original enumerable public port and bound actions', () => {
    const owner = new RaidConnection({
        healthUrl: 'https://example.invalid/health',
        tier: 1,
        visibility: null,
    });
    assert.deepEqual(Object.keys(owner), keys);
    assert.deepEqual({ ...owner }.ready, false);
    assert.equal(owner.tick, 0);
    assert.equal(owner.confirmedTick, 0);
    assert.equal(owner.playerId, undefined);
    assert.equal(owner.lastClose, null);
    for (const key of keys.slice(2, 7)) {
        const descriptor = Object.getOwnPropertyDescriptor(owner, key);
        assert.equal(descriptor.enumerable, true);
        assert.equal(typeof descriptor.get, 'function');
    }
    assert.equal(owner.connection.ended, false);
    const { close, advance } = owner;
    assert.equal(advance(0), 0);
    close();
    assert.equal(owner.connection.ended, true);
    assert.equal(owner.ready, false);
});

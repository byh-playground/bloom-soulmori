import assert from 'node:assert/strict';
import test from 'node:test';
import { startLocalRelay } from '../server/local.js';
import { RAID_COMPATIBILITY } from '../src/raid/network-settings.js';

test('local room pools isolate availability and retain their advertised URL after shutdown', async () => {
    const [a, b] = await Promise.all([startLocalRelay({ port: 0 }), startLocalRelay({ port: 0 })]);
    const first = a.url;
    try {
        assert.notEqual(a.url, b.url);
        a.setAvailable(false);
        const [left, right] = await Promise.all(
            [a, b].map(async ({ url }) => (await fetch(url + '/health')).json()),
        );
        assert.deepEqual(left, { ...RAID_COMPATIBILITY, available: false });
        assert.deepEqual(right, { ...RAID_COMPATIBILITY, available: true });
    } finally {
        await Promise.all([a.close(), b.close()]);
    }
    assert.equal(a.url, first);
});

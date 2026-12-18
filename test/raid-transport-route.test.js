import assert from 'node:assert/strict';
import test from 'node:test';
import {
    browserRaidChannel,
    raidRoomId,
    wantsBrowserRaid,
} from '../src/raid/relay/raid-transport-route.js';
import { createBrowserRaidRelay } from '../src/raid/relay/browser-raid-relay.js';

test('fresh advertisement and existing tickets use distinct transport route rules', () => {
    const room = 'raid-1-0';
    const rtc = browserRaidChannel(room);
    assert.notEqual(rtc, room);
    assert.equal(raidRoomId(rtc), room);
    assert.equal(wantsBrowserRaid({ requested: 'prefer' }), true);
    assert.equal(wantsBrowserRaid({ requested: null }), false);
    assert.equal(wantsBrowserRaid({ requested: 'prefer', channel: room, ticket: 'one' }), false);
    assert.equal(wantsBrowserRaid({ requested: 'wss', channel: rtc, ticket: 'two' }), true);
});

test('an unused RTC reservation frees occupancy without creating a player', () => {
    const room = createBrowserRaidRelay();
    try {
        const lease = room.reserve();
        assert.ok(lease);
        assert.deepEqual(room.occupancy(), { playing: 0, occupied: 1 });
        assert.equal(room.cancelReservation(lease.ticket), true);
        assert.equal(room.cancelReservation(lease.ticket), false);
        assert.deepEqual(room.occupancy(), { playing: 0, occupied: 0 });
    } finally {
        room.close();
    }
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { RaidTransportRoute } from '../src/raid/relay/raid-transport-route.js';
import { RaidCarrierPolicy } from '../src/raid/relay/browser-raid-carrier-route.js';
import { createBrowserRaidRelay } from '../src/raid/relay/browser-raid-relay.js';

test('fresh advertisement and existing tickets use distinct transport route rules', () => {
    const room = 'raid-1-0';
    const rtc = RaidTransportRoute.browserRaidChannel(room);
    assert.notEqual(rtc, room);
    assert.equal(RaidTransportRoute.raidRoomId(rtc), room);
    assert.equal(RaidTransportRoute.wantsBrowserRaid({ requested: 'prefer' }), true);
    assert.equal(RaidTransportRoute.wantsBrowserRaid({ requested: null }), true);
    assert.equal(RaidTransportRoute.requestedRaidTransport({ requested: null }), 'mesh');
    assert.equal(RaidTransportRoute.requestedRaidTransport({ requested: 'wss' }), 'wss');
    assert.equal(RaidTransportRoute.requestedRaidTransport({ requested: 'star' }), 'star');
    assert.equal(
        RaidTransportRoute.wantsBrowserRaid({ requested: 'prefer', channel: room, ticket: 'one' }),
        false,
    );
    assert.equal(
        RaidTransportRoute.wantsBrowserRaid({ requested: 'wss', channel: rtc, ticket: 'two' }),
        true,
    );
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

test('fresh fallback walks Mesh to Star to WSS without swallowing auth, protocol or abort failures', () => {
    class NegotiationFailure extends Error {}
    const select = (value, credentials) =>
        RaidCarrierPolicy.selectBrowserRaidCarrier(credentials, new URLSearchParams(value));
    const mesh = select('');
    const star = select('browserStar=star');
    const wss = select('browserStar=wss');
    assert.equal(mesh.mode, 'mesh');
    const state = { error: new NegotiationFailure(), rtcFailure: NegotiationFailure };
    assert.equal(RaidCarrierPolicy.nextFreshRaidCarrier(mesh, state), star);
    assert.equal(RaidCarrierPolicy.nextFreshRaidCarrier(star, state), wss);
    assert.equal(RaidCarrierPolicy.nextFreshRaidCarrier(wss, state), null);
    assert.equal(
        RaidCarrierPolicy.nextFreshRaidCarrier(mesh, { ...state, signal: AbortSignal.abort() }),
        null,
    );
    const credentials = { channel: 'mesh-raid-1-0', ticket: 'exact' };
    assert.equal(select('browserStar=star', credentials), mesh);
    assert.equal(RaidCarrierPolicy.nextFreshRaidCarrier(mesh, { ...state, credentials }), null);
    for (const failure of ['invalid-session', 'version-mismatch', 'fenced authority', '1012'])
        assert.equal(
            RaidCarrierPolicy.nextFreshRaidCarrier(mesh, { ...state, error: new Error(failure) }),
            null,
        );
});

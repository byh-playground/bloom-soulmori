import assert from 'node:assert/strict';
import { once } from 'node:events';
import { ProgressionProfile } from '../src/progression/model.js';
import { RAID_CHANNELS, RAID_COMPATIBILITY } from '../src/raid/network-settings.js';
import {
    CHANNEL_JOIN_CLOSE_CODES,
    matchesMultiplayerVersion,
    parseGuestProfile,
} from '../src/vendor/gamekit/transport.js';

const url = new URL(process.env.RELAY_HEALTH_URL);
assert.ok(['https:', 'http:'].includes(url.protocol) && /\/health\/?$/.test(url.pathname));
url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
url.pathname = url.pathname.replace(/\/health\/?$/, '/multiplayer');
url.search = '?tier=1';
const wss = new URL(url);
wss.searchParams.set('browserStar', 'wss');

async function checkDefaultMeshAdmission() {
    const socket = new WebSocket(url);
    const signal = AbortSignal.timeout(RAID_CHANNELS.joinTimeoutMs);
    try {
        const closed = once(socket, 'close', { signal });
        const [first] = await Promise.race([once(socket, 'message', { signal }), closed]);
        assert.notEqual(first.type, 'close', 'Default Mesh closed before no-ticket signaling');
        const admission = JSON.parse(first.data);
        // A vacant room offers authority. A live room instead returns a delegated guest edge.
        assert.ok(
            ['raid-star-offer', 'raid-star-edge', 'welcome'].includes(admission.type),
            'Default path did not advertise browser authority',
        );
        assert.match(admission.channel, /^mesh-/u);
        if (admission.type === 'welcome')
            assert.ok(matchesMultiplayerVersion(RAID_COMPATIBILITY, admission));
        else assert.ok(Number.isSafeInteger(admission.epoch));
        socket.close(1000, 'Smoke reserved no game seat');
        const [close] = await closed;
        assert.equal(close.code, 1000);
    } finally {
        socket.close();
    }
}

const guest = parseGuestProfile({ nickname: '배포 확인', displayId: 'TEST' });
assert.ok(guest);
const meta = {
    guest,
    loadout: ProgressionProfile.getLoadout(ProgressionProfile.defaultProfile(42)),
};

async function checkAdmission(version, expectedClose) {
    const socket = new WebSocket(wss);
    const signal = AbortSignal.timeout(RAID_CHANNELS.joinTimeoutMs);
    try {
        const closed = once(socket, 'close', { signal });
        const [first] = await Promise.race([once(socket, 'message', { signal }), closed]);
        if (first.type === 'close') throw Error('Relay closed before welcome: ' + first.code);
        const welcome = JSON.parse(first.data);
        assert.equal(welcome.type, 'welcome');
        assert.ok(matchesMultiplayerVersion(RAID_COMPATIBILITY, welcome));
        assert.ok(welcome.playerId && welcome.channel);
        let joined = false;
        socket.addEventListener('message', ({ data }) => {
            if (typeof data !== 'string' || joined) return;
            const message = JSON.parse(data);
            if (message.type !== 'start') return;
            joined = message.events.some(
                (event) => event.type === 'join' && event.playerId === welcome.playerId,
            );
            socket.send(JSON.stringify({ type: 'leave' }));
        });
        socket.send(JSON.stringify({ type: 'hello', ...RAID_COMPATIBILITY, version, meta }));
        const [close] = await closed;
        assert.equal(close.code, expectedClose);
        assert.equal(joined, expectedClose === 1000);
    } finally {
        socket.close();
    }
}

await checkDefaultMeshAdmission();
await checkAdmission(
    'invalid-' + RAID_COMPATIBILITY.version,
    CHANNEL_JOIN_CLOSE_CODES.versionMismatch,
);
await checkAdmission(RAID_COMPATIBILITY.version, 1000);
console.log(
    'Raid smoke passed: default Mesh signaling, WSS version rejection, admission and clean leave',
);

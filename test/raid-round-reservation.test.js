import { strict as assert } from 'node:assert';
import test from 'node:test';
import { RaidRelayRoom } from '../src/raid/relay/relay-core.js';
import { RAID_COMPATIBILITY } from '../src/raid/network-settings.js';
import { CHANNEL_JOIN_CLOSE_CODES } from '../src/vendor/gamekit/transport.js';

class Guest extends EventTarget {
    readyState = 1;
    bufferedAmount = 0;
    messages = [];
    send(data) {
        if (typeof data === 'string') this.messages.push(JSON.parse(data));
    }
    request(data) {
        this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(data) }));
    }
    close(code) {
        this.readyState = 3;
        this.code = code;
    }
}
function connect(room, lease) {
    const guest = new Guest();
    room.connect(guest, lease);
    return guest;
}
function enter(room, lease) {
    const guest = connect(room, lease);
    assert.equal(guest.messages[0]?.type, 'welcome');
    assert.equal(guest.messages[0].ticket, lease.ticket);
    guest.request({ type: 'hello', ...RAID_COMPATIBILITY, meta: {} });
    assert.equal(guest.messages.at(-1).type, 'start');
    return guest;
}
function rejected(room, lease) {
    const guest = connect(room, lease);
    assert.equal(guest.code, CHANNEL_JOIN_CLOSE_CODES.invalidSession);
    assert.equal(guest.messages.length, 0);
}

test('마지막 참가자 퇴장과 새 공개 좌석 연결이 교차해도 원래 예약만 한 번 입장한다', () => {
    let now = 1000;
    const room = new RaidRelayRoom({ now: () => now });
    const current = room.reserve();
    const a = enter(room, current);
    const next = room.reserve({ playingOnly: true });
    const cancelled = room.reserve();
    assert.equal(room.cancelReservation(cancelled.ticket), true);
    const other = new RaidRelayRoom();
    rejected(other, next);
    other.close();
    a.request({ type: 'leave' });
    assert.deepEqual(room.occupancy(), { playing: 0, occupied: 1 });
    rejected(room, current);
    rejected(room, { ...current, resume: true });
    rejected(room, cancelled);
    rejected(room, { ticket: 'unknown' });
    rejected(room, { ...next, resume: true });
    now = next.expiresAt - 1;
    const b = enter(room, next);
    rejected(room, next);
    const expired = room.reserve();
    now = expired.expiresAt - 1;
    b.dispatchEvent(new Event('close'));
    assert.deepEqual(room.occupancy(), { playing: 0, occupied: 1 });
    rejected(room, { ...next, resume: true });
    now = expired.expiresAt;
    rejected(room, expired);
    assert.equal(room.occupancy().occupied, 0);
    room.close();
});

test('비공개 파티의 남은 표와 닫힌 방의 미사용 예약은 다음 판에 이어지지 않는다', () => {
    const room = new RaidRelayRoom();
    const { tickets } = room.reserve({ partySize: 2 });
    const host = enter(room, { ticket: tickets[0], party: true });
    host.request({ type: 'leave' });
    rejected(room, { ticket: tickets[1], party: true });
    assert.equal(room.occupancy().occupied, 0);
    const publicRoom = new RaidRelayRoom();
    const lease = publicRoom.reserve();
    publicRoom.close();
    rejected(publicRoom, lease);
    room.close();
});

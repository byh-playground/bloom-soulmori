import { CHANNEL_JOIN_CLOSE_CODES } from '../../vendor/gamekit/transport.js';

export class RaidPeerRoster extends Map {
    expire(room) {
        for (const peer of [...this.values()]) {
            if (
                peer.socket &&
                !peer.streaming &&
                (peer.waiting?.deadline ?? peer.expires) <= room.now()
            ) {
                peer.socket.close(CHANNEL_JOIN_CLOSE_CODES.retryLater, 'Join timeout');
            }
            if (!peer.socket && peer.expires <= room.now()) {
                if (room.host && peer.admitted)
                    room.membership('leave', peer, Math.max(room.host.nextTick, peer.activation));
                this.delete(peer.ticket);
            }
        }
    }
    afterRemoval(peer, room) {
        if (!room.host) return;
        if (![...this.values()].some((p) => p.socket && p.streaming)) {
            if (room.recoverable) return; // The staged world and canonical journal live in this relay's RAM.
            // No live replica can donate a checkpoint. This is a nonpersistent room.
            for (const p of this.values()) {
                room.rejectPending(p);
                p.clearSocket();
            }
            room.reset();
            return;
        }
        if (room.joinClosed()) return;
        for (const p of this.values()) {
            if (p.waiting?.donor === peer.id) room.requestSnapshot(p);
        }
    }

    broadcast(host, port, kind, original, canonical) {
        const send = port?.[kind]?.({
            group: host.group,
            tick: host.nextTick,
            playerIndex: (playerId) => host.playerIndex(playerId),
            canonical,
        });
        for (const peer of this.values()) {
            if (peer.streaming && !send?.(peer, (data) => peer.stream(data))) peer.stream(original);
        }
    }
    // 공개 방의 마지막 참가자가 퇴장하는 동안 새 WebSocket의 예약이 이미 발급될 수 있다.
    // 기존 참가자와 재접속 대기 좌석만 제거해 미사용 예약의 티켓과 만료 시각을 그대로 둔다.
    releaseRoundSeats(seats) {
        for (const { ticket, connection } of this.values()) {
            if (seats.disconnect(ticket, connection, { hold: false })) continue;
            // 끊긴 이전 참가자의 대기만 동기적으로 소진한다. 소켓을 연결하거나 새 표를 발급하지 않는다.
            const held = seats.tryResume(ticket);
            if (held.status === 'resumed')
                seats.disconnect(ticket, held.connection, { hold: false });
        }
    }
}

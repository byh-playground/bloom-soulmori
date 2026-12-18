import { createWebRTCPeer } from '../../vendor/gamekit/transport.js';
import { RtcRelaySocket } from './rtc-relay-socket.js';

/** Dial a single authorized owner/guest edge via GameKit signaling. */
export async function openRaidRtcPeer({
    id,
    epoch,
    remoteId,
    initiator,
    send,
    subscribe,
    signal,
    rtcConfig,
}) {
    const peer = await createWebRTCPeer({
        initiator,
        remoteId,
        rtcConfig,
        signal,
        signaler: {
            id,
            async send(to, message) {
                if (!(await send({ type: 'raid-star-signal', epoch, to, message })))
                    throw new Error('Raid signaling route unavailable');
            },
            subscribe(onSignal) {
                return subscribe((packet) => {
                    if (
                        packet?.type === 'raid-star-signal' &&
                        packet.epoch === epoch &&
                        packet.from === remoteId &&
                        packet.to === id
                    )
                        onSignal(packet);
                });
            },
        },
    });
    const channel = peer.transport.controlChannel;
    const socket = new RtcRelaySocket(channel);
    channel.addEventListener('close', peer.close, { once: true });
    return {
        socket,
        channel,
        close: peer.close,
        async readPayloadBytes() {
            const stats = await peer.peerConnection.getStats();
            for (const row of stats.values()) {
                if (row.type === 'data-channel' && row.label === 'control')
                    return row.bytesSent ?? 0;
            }
            return 0;
        },
    };
}

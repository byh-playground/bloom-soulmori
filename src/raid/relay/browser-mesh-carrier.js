import { createMeshHostCommandPort } from '../../vendor/gamekit/multiplayer.js';
import { MeshPeerFleet } from '../../vendor/gamekit/transport.js';
import { RAID_CHANNELS, RAID_COMMAND_BYTES, RAID_SEQUENCE_STRIDE } from '../network-settings.js';
import { validRaidCommand } from '../simulation/participant.js';
import { sendRaidMessage } from './relay-wire.js';
import { MeshPreviewSocket } from './mesh-preview-socket.js';
import { RAID_MESH_CLOCK } from './relay-clock.js';

// One negotiated carrier owns the optional direct-input sideband and its control messages.
export function createBrowserMeshCarrier({ send, localhost, broadcastToGuests, query }) {
    const seats = new WeakMap();
    let decorated;
    let roster;
    const fleet = new MeshPeerFleet({
        send,
        rtcConfig: localhost ? { iceServers: [] } : undefined,
        signalType: 'raid-mesh-signal',
        snapshotBytes: RAID_CHANNELS.snapshotBytes,
        payloadBytes: RAID_COMMAND_BYTES,
        validPayload: validRaidCommand,
        hostSend: broadcastToGuests,
        receiveDirect: (binding, input) => decorated?.trustDirect(binding, input),
    });
    const commandPort = createMeshHostCommandPort({
        payloadBytes: RAID_COMMAND_BYTES,
        messagePrefix: 'raid-mesh',
        sendLocal: sendRaidMessage,
        connectionOf: (peer) => peer.sequenceBase / RAID_SEQUENCE_STRIDE,
        onSeat(socket, { group, playerId, playerIndex, activeAt, connection }) {
            const controlSeat = seats.get(socket);
            if (!controlSeat) return;
            send({
                type: 'raid-mesh-bind',
                roomId: group.id,
                epoch: group.epoch,
                binding: { controlSeat, playerId, index: playerIndex, activeAt, connection },
            });
        },
    });
    const control = new Map([
        [
            'raid-mesh-roster',
            (packet) => {
                roster = fleet.roster(packet);
                if (roster) decorated?.bindRoster(roster);
            },
        ],
        ['raid-mesh-signal', (packet) => fleet.signal(packet)],
    ]);
    return {
        ownerRelay: { commandPort, clock: RAID_MESH_CLOCK },
        trackSeat: (socket, identity) => seats.set(socket, identity),
        decorate(socket) {
            decorated = new MeshPreviewSocket(socket, (input) => fleet.publish(input), {
                authorityClock:
                    query.get('browserStar') !== 'mesh-preview' || query.get('meshClock') === '1',
            });
            if (roster) decorated.bindRoster(roster);
            return decorated;
        },
        receiveControl(packet) {
            const handle = control.get(packet.type);
            if (!handle) return false;
            handle(packet);
            return true;
        },
        close: () => fleet.close(),
    };
}

import { createMeshHostCommandPort } from './mesh-host-command-port.js';
import { MeshPreviewFleet } from './mesh-preview-fleet.js';
import { MeshPreviewSocket } from './mesh-preview-socket.js';
import { RAID_MESH_CLOCK } from './relay-clock.js';

// One negotiated carrier owns the optional direct-input sideband and its control messages.
export function createBrowserMeshCarrier({ send, localhost, broadcastToGuests, query }) {
    const seats = new WeakMap();
    let decorated;
    let roster;
    const fleet = new MeshPreviewFleet({
        send,
        localhost,
        hostSend: broadcastToGuests,
        receiveDirect: (binding, input) => decorated?.trustDirect(binding, input),
    });
    const commandPort = createMeshHostCommandPort({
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

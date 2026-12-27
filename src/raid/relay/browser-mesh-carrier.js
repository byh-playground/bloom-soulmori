import { createMeshHostCommandPort } from '../../vendor/gamekit/multiplayer.js';
import { MeshPeerFleet } from '../../vendor/gamekit/transport.js';
import { RAID_CHANNELS, RAID_COMMAND_BYTES, RAID_SEQUENCE_STRIDE } from '../network-settings.js';
import { RaidCommandBatch } from '../simulation/participant.js';
import { MeshPreviewSocket } from './mesh-preview-socket.js';
import { RAID_MESH_CLOCK } from './relay-clock.js';

// One negotiated carrier owns the optional direct-input sideband and its control messages.
export class BrowserMeshCarrier {
    #seats = new WeakMap();
    #decorated;
    #roster;
    #fleet;
    #control;
    #query;
    constructor({ send, localhost, broadcastToGuests, query }) {
        this.#query = query;
        const seats = this.#seats;

        const fleet = (this.#fleet = new MeshPeerFleet({
            send,
            rtcConfig: localhost ? { iceServers: [] } : undefined,
            signalType: 'raid-mesh-signal',
            snapshotBytes: RAID_CHANNELS.snapshotBytes,
            payloadBytes: RAID_COMMAND_BYTES,
            validPayload: RaidCommandBatch.valid,
            hostSend: broadcastToGuests,
            receiveDirect: (binding, input) => this.#decorated?.trustDirect(binding, input),
        }));
        const commandPort = createMeshHostCommandPort({
            payloadBytes: RAID_COMMAND_BYTES,
            messagePrefix: 'raid-mesh',
            sendLocal: (peer, data) => peer.send(data),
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
        this.#control = new Map([
            [
                'raid-mesh-roster',
                (packet) => {
                    this.#roster = fleet.roster(packet);
                    if (this.#roster) this.#decorated?.bindRoster(this.#roster);
                },
            ],
            ['raid-mesh-signal', (packet) => fleet.signal(packet)],
        ]);
        this.ownerRelay = { commandPort, clock: RAID_MESH_CLOCK };
    }
    static create(options) {
        return new BrowserMeshCarrier(options);
    }
    trackSeat(socket, identity) {
        return this.#seats.set(socket, identity);
    }
    decorate(socket) {
        this.#decorated = new MeshPreviewSocket(socket, (input) => this.#fleet.publish(input), {
            authorityClock:
                this.#query.get('browserStar') !== 'mesh-preview' ||
                this.#query.get('meshClock') === '1',
        });
        if (this.#roster) this.#decorated.bindRoster(this.#roster);
        return this.#decorated;
    }
    receiveControl(packet) {
        const handle = this.#control.get(packet.type);
        if (!handle) return false;
        handle(packet);
        return true;
    }
    close() {
        return this.#fleet.close();
    }
}

import { createMeshIdentity } from '../src/vendor/gamekit/game-server.js';
// One browser-owned mesh epoch. The directory still owns the seats and party leases.
export class RaidBrowserMesh {
    #sockets;
    #owner;
    #send;
    #bound;
    #meshScope;
    #meshIdentity;
    constructor({ sockets, owner, authority, send, bound }, { groupId, epoch }) {
        this.#sockets = sockets;
        this.#owner = owner;
        this.#send = send;
        this.#bound = bound;
        this.#meshScope = { roomId: groupId, epoch };
        this.#meshIdentity = createMeshIdentity({
            signalType: 'raid-mesh-signal',
            authority,
            roomId: groupId,
            authSeat: (socket) => {
                const candidate = this.#sockets.get(socket);
                return candidate?.started || candidate?.edgeOpen ? candidate.id : null;
            },
            socketForSeat: (id) =>
                [...this.#sockets.values()].find((seat) => seat.id === id)?.socket,
            send,
        });
    }

    announce() {
        for (const entry of this.#sockets.values())
            if (entry.started || entry.edgeOpen)
                this.#send(entry.socket, {
                    type: 'raid-mesh-roster',
                    ...this.#meshScope,
                    host: this.#owner()?.id,
                    seats: this.#meshIdentity.snapshot(),
                    you: entry.id,
                });
    }

    receive(seat, message) {
        if (message.type === 'raid-mesh-bind') {
            if (this.#meshIdentity.bind(seat.socket, message)) {
                this.announce();
                const bound = [...this.#sockets.values()].find(
                    (entry) => entry.id === message.binding.controlSeat,
                );
                if (bound?.party) this.#bound(bound);
            }
            return true;
        }
        if (message.type === 'raid-mesh-signal') {
            this.#meshIdentity.signal(seat.socket, message);
            return true;
        }
        return false;
    }

    disconnect(socket, seat) {
        const binding = this.#meshIdentity
            .snapshot()
            .find((entry) => entry.controlSeat === seat.id);
        if (binding) this.#meshIdentity.unbind(socket, binding.connection);
    }
}

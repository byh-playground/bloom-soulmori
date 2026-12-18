import { RaidBrowserReservations } from './raid-browser-reservations.js';
import { RaidOwnerFence } from './raid-owner-fence.js';
import { createRaidStarSignalRouter } from './raid-star-signal.js';

// Authenticated control-plane only. It never accepts or seals gameplay input.
// Callers acquire the socket/seat pair through the existing WSS room admission.
export class RaidBrowserStarControl {
    #server = {};
    #fence;
    #readSeat;
    #send;
    #onAssignment;
    #offered = null;
    #owner = null;
    #live = false;
    #reserves;
    #routeSignal;
    #readOwner;

    constructor({ clock, makeToken, leaseMs, readSeat, socketForSeat, send, onAssignment }) {
        this.#readSeat = readSeat;
        this.#send = send;
        this.#onAssignment = onAssignment;
        this.#fence = new RaidOwnerFence({ server: this.#server, clock, makeToken, leaseMs });
        const readOwner = () => {
            if (
                !this.#live ||
                !this.#owner ||
                !this.#fence.allows(this.#owner.socket, this.#owner.epoch)
            )
                return null;
            return this.#owner;
        };
        this.#readOwner = readOwner;
        this.#reserves = new RaidBrowserReservations({ readOwner: readOwner, send });
        this.#routeSignal = createRaidStarSignalRouter({
            owner: readOwner,
            seatForSocket: readSeat,
            socketForSeat,
            send,
        });
    }

    offer(socket, groupId) {
        const host = this.#readSeat(socket);
        if (!host || typeof groupId !== 'string' || groupId.length < 1 || groupId.length > 256)
            return false;
        const grant = this.#fence.offerInitialBrowser(this.#server, socket);
        if (!grant) return false;
        this.#offered = { socket, groupId, host, epoch: grant.epoch };
        if (this.#send(socket, { type: 'raid-star-offer', groupId, host, ...grant })) return true;
        this.#fence.fence(socket, grant.epoch);
        this.#offered = null;
        return false;
    }

    #activate(socket, packet) {
        const offer = this.#offered;
        if (!offer || offer.socket !== socket || this.#readSeat(socket) !== offer.host)
            return false;
        const leaseMs = this.#fence.activateBrowser(socket, packet);
        if (leaseMs === null) return false;
        this.#offered = null;
        this.#owner = offer;
        const { epoch, groupId, host } = offer;
        if (
            !this.#send(socket, {
                type: 'raid-star-lease',
                epoch,
                groupId,
                leaseMs,
                requestId: packet.requestId,
            })
        ) {
            this.disconnect(socket);
            this.fallbackBeforeStart();
            return false;
        }
        this.#onAssignment({ epoch, groupId, host, leaseMs });
        return true;
    }

    receive(socket, packet) {
        if (!this.#readSeat(socket)) return false;
        if (packet?.type === 'raid-star-ready') return this.#activate(socket, packet);
        if (packet?.type === 'raid-star-seat-reply') return this.#reserves.receive(socket, packet);
        if (packet?.type === 'raid-star-signal') return this.#routeSignal(socket, packet);
        if (packet?.type === 'raid-star-started') {
            if (!this.#fence.markLive(socket, packet.epoch)) return false;
            this.#live = true;
            return this.#send(socket, { type: 'raid-star-start-granted', epoch: packet.epoch });
        }
        if (packet?.type !== 'raid-star-renew') return false;
        const leaseMs = this.#fence.renew(socket, packet.epoch);
        return (
            leaseMs !== null &&
            this.#send(socket, {
                type: 'raid-star-lease',
                epoch: packet.epoch,
                leaseMs,
                requestId: packet.requestId,
            })
        );
    }

    cutoverOwner() {
        const owner = this.#readOwner();
        return (
            owner && {
                identity: owner.socket,
                socket: owner.socket,
                roomId: owner.groupId,
                epoch: owner.epoch,
            }
        );
    }

    fenceCutoverOwner(owner) {
        if (
            this.#readOwner()?.socket !== owner.socket ||
            !this.#fence.fence(owner.socket, owner.epoch)
        )
            return false;
        this.#reserves.fence();
        return true;
    }

    markServerStarted(epoch) {
        return this.#fence.markLive(this.#server, epoch);
    }

    request(kind, options) {
        return this.#reserves.request(kind, options);
    }

    disconnect(socket) {
        if (this.#offered?.socket === socket) {
            this.#fence.fence(socket, this.#offered.epoch);
            this.#offered = null;
        }
        if (this.#owner?.socket !== socket) return false;
        this.#fence.fence(socket, this.#owner.epoch);
        this.#reserves.fence();
        return true;
    }

    fallbackBeforeStart() {
        if (!this.#owner) return null;
        const epoch = this.#fence.fallbackBeforeStart(this.#server, this.#owner.epoch);
        if (epoch === null) return null;
        this.#owner = null;
        this.#live = false;
        this.#reserves.fence();
        this.#onAssignment({ epoch, host: null });
        return epoch;
    }
}

import { RaidSeatPolicy } from '../src/raid/relay/relay-facade.js';
import { RAID_CHANNELS } from '../src/raid/network-settings.js';

// One private launch has its own room. The initial capability list is never
// reused, even after a disconnect, expiry, or authority handoff.
export class RaidPartyLeases {
    #core;
    #private = false;
    #pending = null;
    constructor(core) {
        this.#core = core;
    }
    get exclusive() {
        return this.#private;
    }
    reset() {
        if (this.#pending) this.abort(this.#pending);
    }
    get(ticket) {
        return this.#pending?.tickets.includes(ticket) ? this.#pending : null;
    }
    reserve(options, control) {
        if (!RaidSeatPolicy.validPartySize(options.partySize)) return null;
        const lease = this.#core.reserve(options);
        if (!lease) return null;
        this.#private = true;
        const party = {
            ...lease,
            control,
            sockets: new Map(),
            bound: new Set(),
        };
        this.#pending = party;
        party.timer = setTimeout(() => this.abort(party), RAID_CHANNELS.reservationMs);
        party.timer.unref?.();
        return lease;
    }

    bound({ party, socket }) {
        party.bound.add(socket);
        if (party.bound.size === party.tickets.length) this.#finish(party);
    }

    #finish(party) {
        clearTimeout(party.timer);
        this.#pending = null;
        for (const seat of party.sockets.values()) seat.party = null;
    }

    abort(party) {
        if (this.#pending !== party) return false;
        this.#finish(party);
        // Closing the owner also terminates its private browser-side seat table.
        for (const ticket of party.tickets) this.#core.cancelReservation(ticket);
        for (const { socket } of party.sockets.values()) {
            if (socket.readyState === 1) socket.close(1012, 'Party admission canceled');
        }
        return true;
    }

    cancel(tickets) {
        const party = this.#pending;
        if (
            !party ||
            !Array.isArray(tickets) ||
            tickets.length !== party.tickets.length ||
            !party.tickets.every((ticket, index) => tickets[index] === ticket)
        )
            return false;
        return this.abort(party);
    }
}

import { RAID_CHANNELS } from '../src/raid/network-settings.js';

// The room and a live browser own different seat tables. Leases remember the
// issuer so cancellation never releases seats on a successor.
export class RaidPartyLeases {
    #parties = new Map();
    #core;
    #control;
    #admissions;
    cold = null;
    constructor(core, control, admissions) {
        this.#core = core;
        this.#control = control;
        this.#admissions = admissions;
    }
    reset() {
        for (const party of new Set(this.#parties.values())) void this.abort(party);
    }
    get(ticket) {
        return this.#parties.get(ticket);
    }
    async reserve(options, cold) {
        const control = this.#control();
        const expiresAt = Date.now() + RAID_CHANNELS.reservationMs;
        const lease = cold
            ? this.#core.reserve(options)
            : await control.request('reserveParty', options);
        if (!lease || this.#control() !== control) return null;
        if (
            lease.tickets.some(
                (ticket) => this.#parties.has(ticket) || this.#admissions.has(ticket),
            )
        )
            return null;
        const party = {
            tickets: lease.tickets,
            cold,
            control,
            sockets: new Map(),
            bound: new Set(),
            expiresAt,
        };
        if (cold) this.cold = party;
        for (const ticket of party.tickets) this.#parties.set(ticket, party);
        party.timer = setTimeout(() => void this.abort(party), Math.max(0, expiresAt - Date.now()));
        party.timer.unref?.();
        return { tickets: party.tickets, expiresAt };
    }

    bound({ party, socket }) {
        party.bound.add(socket);
        if (party.bound.size === 2) this.#finish(party);
    }

    #finish(party) {
        clearTimeout(party.timer);
        if (this.cold === party) this.cold = null;
        for (const ticket of party.tickets) this.#parties.delete(ticket);
        for (const seat of party.sockets.values()) seat.party = null;
    }

    async abort(party) {
        if (!party || this.#parties.get(party.tickets[0]) !== party) return false;
        this.#finish(party);
        if (party.cold) for (const ticket of party.tickets) this.#core.cancelReservation(ticket);
        for (const { socket } of party.sockets.values()) {
            if (socket.readyState === 1) socket.close(1012, 'Party admission canceled');
        }
        if (!party.cold && this.#control() === party.control) {
            // A retired owner cannot accept further RPCs. Its unused leases
            // expire independently even if the reply was lost.
            try {
                await party.control.request('cancelParty', { tickets: party.tickets });
            } catch {
                return false;
            }
        }
        return true;
    }

    async cancel(tickets) {
        if (!Array.isArray(tickets) || tickets.length !== 2 || tickets[0] === tickets[1])
            return false;
        const party = this.#parties.get(tickets[0]);
        if (!party || party !== this.#parties.get(tickets[1])) return false;
        return this.abort(party);
    }
}

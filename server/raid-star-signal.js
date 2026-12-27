const SIGNAL_LIMIT = 65_536;
const SIGNALS = new Set(['offer', 'answer', 'ice', 'bye']);

/** Forwards authorized star messages only between the active room owner and its peers. */
export class RaidStarSignalRouter {
    #owner;
    #seatForSocket;
    #socketForSeat;
    #send;
    constructor({ owner, seatForSocket, socketForSeat, send }) {
        this.#owner = owner;
        this.#seatForSocket = seatForSocket;
        this.#socketForSeat = socketForSeat;
        this.#send = send;
    }
    static #belongs(from, to, host, type) {
        if (from === to || (from !== host && to !== host)) return false;
        if (type === 'offer') return to === host;
        if (type === 'answer') return from === host;
        return true;
    }
    route(authenticatedSocket, request) {
        const current = this.#owner();
        const from = this.#seatForSocket(authenticatedSocket);
        const message = request?.message;
        const type = message?.type;
        if (
            !current ||
            !from ||
            request?.epoch !== current.epoch ||
            !SIGNALS.has(type) ||
            typeof request.to !== 'string' ||
            !RaidStarSignalRouter.#belongs(from, request.to, current.host, type) ||
            JSON.stringify(message).length > SIGNAL_LIMIT
        )
            return false;
        const socket = this.#socketForSeat(request.to);
        if (!socket) return false;
        return this.#send(socket, {
            type: 'raid-star-signal',
            epoch: current.epoch,
            from,
            to: request.to,
            message,
        });
    }
}

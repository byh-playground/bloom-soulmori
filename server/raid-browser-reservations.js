const PENDING = 64;
const OPS = new Set(['reserve', 'occupancy', 'reserveParty']);

/** The existing directory may request reservations from its one current seat owner. */
export class RaidBrowserReservations {
    #readOwner;
    #send;
    #timeout;
    #pending = new Map();
    #sequence = 0;

    static #safeReply(kind, value, partySize) {
        if (kind === 'reserveParty')
            return (
                value === null ||
                (Array.isArray(value?.tickets) &&
                    value.tickets.length === partySize &&
                    new Set(value.tickets).size === partySize &&
                    value.tickets.every((ticket) =>
                        RaidBrowserReservations.#safeReply('reserve', {
                            ticket,
                            expiresAt: value.expiresAt,
                        }),
                    ))
            );
        if (kind === 'reserve')
            return (
                value === null ||
                (typeof value?.ticket === 'string' &&
                    value.ticket.length <= 256 &&
                    value.ticket.length > 0 &&
                    Number.isFinite(value.expiresAt))
            );
        return (
            Number.isSafeInteger(value?.playing) &&
            Number.isSafeInteger(value?.occupied) &&
            value.playing >= 0 &&
            value.occupied >= value.playing &&
            value.occupied <= 30
        );
    }

    constructor({ readOwner, send, timeoutMs = 1200 }) {
        if (
            typeof readOwner !== 'function' ||
            typeof send !== 'function' ||
            !Number.isFinite(timeoutMs) ||
            timeoutMs <= 0
        )
            throw new TypeError('Invalid raid reservation routing');
        this.#readOwner = readOwner;
        this.#send = send;
        this.#timeout = timeoutMs;
    }

    request(kind, options) {
        const owner = this.#readOwner();
        if (!owner?.socket || !OPS.has(kind) || this.#pending.size >= PENDING) return null;
        const id = ++this.#sequence;
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                this.#pending.delete(id);
                reject(new Error('Raid seat owner unavailable'));
            }, this.#timeout);
            this.#pending.set(id, {
                socket: owner.socket,
                epoch: owner.epoch,
                kind,
                partySize: options?.partySize,
                resolve,
                reject,
                timer,
            });
            try {
                if (
                    !this.#send(owner.socket, {
                        type: 'raid-star-seat',
                        epoch: owner.epoch,
                        id,
                        kind,
                        options,
                    })
                )
                    throw new Error('Raid seat route unavailable');
            } catch (error) {
                this.#settle(id, (request) => request.reject(error));
            }
        });
    }

    receive(authenticatedSocket, packet) {
        const request = this.#pending.get(packet?.id);
        const owner = this.#readOwner();
        if (
            !request ||
            !owner ||
            authenticatedSocket !== owner.socket ||
            request.socket !== owner.socket ||
            request.epoch !== owner.epoch ||
            packet.epoch !== owner.epoch ||
            !RaidBrowserReservations.#safeReply(request.kind, packet.value, request.partySize)
        )
            return false;
        this.#settle(packet.id, (current) => current.resolve(packet.value));
        return true;
    }

    #settle(id, finish) {
        const request = this.#pending.get(id);
        if (!request) return;
        this.#pending.delete(id);
        clearTimeout(request.timer);
        finish(request);
    }

    fence() {
        for (const id of this.#pending.keys())
            this.#settle(id, (request) => request.reject(new Error('Raid seat owner fenced')));
    }
}

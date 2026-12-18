// The control plane uses the authenticated socket as identity. No message-supplied
// player ID can own, renew or fence a room. This gate is not a per-tick ACK.
export class RaidOwnerFence {
    #current;
    #pending = null;
    #clock;
    #makeToken;
    #leaseMs;
    #server;
    #frozen = false;
    #live = false;

    constructor({ server, clock, makeToken, leaseMs }) {
        if (
            !server ||
            typeof clock !== 'function' ||
            typeof makeToken !== 'function' ||
            !Number.isFinite(leaseMs) ||
            leaseMs <= 0
        )
            throw new TypeError('Invalid raid ownership configuration');
        this.#server = server;
        this.#clock = clock;
        this.#makeToken = makeToken;
        this.#leaseMs = leaseMs;
        this.#current = { owner: server, epoch: 0, expires: Infinity };
    }

    #expire() {
        if (!this.#frozen && this.#clock() >= this.#current.expires) this.#frozen = true;
        if (this.#pending && this.#clock() >= this.#pending.expires) this.#pending = null;
    }

    allows(owner, epoch) {
        this.#expire();
        return !this.#frozen && this.#current.owner === owner && this.#current.epoch === epoch;
    }

    offerInitialBrowser(server, candidate) {
        this.#expire();
        if (
            !candidate ||
            candidate === server ||
            server !== this.#server ||
            this.#live ||
            this.#pending ||
            !this.allows(server, this.#current.epoch)
        )
            return null;
        const token = this.#makeToken();
        const epoch = this.#current.epoch + 1;
        this.#pending = { owner: candidate, epoch, token, expires: this.#clock() + this.#leaseMs };
        return { epoch, token };
    }

    activateBrowser(socket, { epoch, token }) {
        this.#expire();
        const offer = this.#pending;
        if (
            this.#frozen ||
            this.#live ||
            !offer ||
            offer.owner !== socket ||
            offer.epoch !== epoch ||
            offer.token !== token
        )
            return null;
        this.#pending = null;
        this.#current = { owner: socket, epoch, expires: this.#clock() + this.#leaseMs };
        return this.#leaseMs;
    }

    renew(owner, epoch) {
        if (owner === this.#server || !this.allows(owner, epoch)) return null;
        this.#current.expires = this.#clock() + this.#leaseMs;
        return this.#leaseMs;
    }

    markLive(owner, epoch) {
        if (!this.allows(owner, epoch)) return false;
        this.#pending = null;
        this.#live = true;
        return true;
    }

    fence(owner, epoch) {
        if (this.#pending?.owner === owner) this.#pending = null;
        if (this.#current.owner !== owner || this.#current.epoch !== epoch) return false;
        this.#frozen = true;
        return true;
    }

    fallbackBeforeStart(server, expectedEpoch) {
        this.#expire();
        if (
            server !== this.#server ||
            !this.#frozen ||
            this.#live ||
            this.#current.epoch !== expectedEpoch
        )
            return null;
        const epoch = expectedEpoch + 1;
        this.#current = { owner: server, epoch, expires: Infinity };
        this.#frozen = false;
        return epoch;
    }
}

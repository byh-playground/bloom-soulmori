import { createRaidSealMirror } from './raid-seal-mirror.js';
import { createLocalRaidSocketPair } from './local-raid-socket.js';
import { createBrowserRaidRelay } from './browser-raid-relay.js';

/** Receives room-owner control only from the authenticated admission socket. */
export class BrowserRaidOwner {
    #send;
    #clock;
    #ready;
    #fenced;
    #offer;
    #pending;
    #next = 0;
    #until = -Infinity;
    #timer;
    #relay;
    #mirror;
    #opened = false;
    #closed = false;

    constructor({ send, onReady, onFenced = () => {}, clock = () => performance.now() }) {
        this.#send = send;
        this.#ready = onReady;
        this.#fenced = onFenced;
        this.#clock = clock;
    }

    offer(packet) {
        if (
            this.#closed ||
            this.#offer ||
            packet?.type !== 'raid-star-offer' ||
            !Number.isSafeInteger(packet.epoch) ||
            packet.epoch < 1 ||
            typeof packet.groupId !== 'string' ||
            typeof packet.token !== 'string'
        )
            return false;
        this.#offer = packet;
        return this.#request('raid-star-ready', { token: packet.token });
    }

    #request(type, fields = {}) {
        const requestId = ++this.#next;
        this.#pending = { id: requestId, time: this.#clock() };
        if (this.#send({ type, requestId, epoch: this.#offer.epoch, ...fields })) return true;
        this.close();
        return false;
    }

    #permit = () => !this.#closed && this.#clock() < this.#until;

    #tick = () => {
        if (!this.#permit()) return this.close();
        if (!this.#pending) this.#request('raid-star-renew');
        if (!this.#closed && this.#pending) {
            this.#timer = setTimeout(this.#tick, Math.max(1, this.#until - this.#clock()));
        }
    };

    #lease(packet) {
        const request = this.#pending;
        if (
            !request ||
            packet.requestId !== request.id ||
            !Number.isFinite(packet.leaseMs) ||
            packet.leaseMs <= 0
        )
            return false;
        this.#pending = null;
        this.#until = request.time + packet.leaseMs;
        if (!this.#permit()) {
            this.close();
            return false;
        }
        clearTimeout(this.#timer);
        this.#timer = setTimeout(this.#tick, Math.max(1, (this.#until - this.#clock()) / 2));
        if (!this.#opened && !this.#relay) {
            this.#mirror = createRaidSealMirror({ epoch: this.#offer.epoch, send: this.#send });
            this.#relay = createBrowserRaidRelay({
                groupId: this.#offer.groupId,
                epoch: this.#offer.epoch,
                permit: this.#permit,
                onSeal: this.#mirror.append,
            });
            // The WSS owner marks the epoch live before the first SIM client sees start.
            if (!this.#send({ type: 'raid-star-started', epoch: this.#offer.epoch })) this.close();
        }
        return true;
    }

    receive(packet) {
        if (packet?.type === 'raid-star-offer') return this.offer(packet);
        if (this.#closed || !this.#offer || packet?.epoch !== this.#offer.epoch) return false;
        if (packet.type === 'raid-star-lease') return this.#lease(packet);
        if (!this.#permit()) return false;
        if (packet.type === 'raid-star-start-granted' && this.#relay && !this.#opened) {
            this.#opened = true;
            this.#ready(this.#relay, this.#offer);
            return true;
        }
        if (this.#opened && packet.type === 'raid-star-cutoff-request') {
            if (packet.groupId !== this.#offer.groupId || typeof packet.nonce !== 'string')
                return false;
            const through = this.#relay.pauseForCutover();
            if (through === null || through === 0) return false;
            const lastSeal = this.#mirror.flushTerminal();
            if (!lastSeal) return false;
            return this.#send({
                type: 'raid-star-cutoff-closed',
                groupId: packet.groupId,
                epoch: packet.epoch,
                nonce: packet.nonce,
                through,
                lastSeal,
            });
        }
        if (!this.#opened || packet.type !== 'raid-star-seat') return false;
        const reply = this.#relay.seatRequest(packet);
        return reply ? this.#send(reply) : false;
    }

    openLocalSeat({ channel, credentials } = {}) {
        if (!this.#opened || !this.#permit()) return null;
        const admission = credentials?.ticket
            ? { ticket: credentials.ticket, resume: true }
            : this.#relay.reserve();
        if (!admission) return null;
        const { client, owner } = createLocalRaidSocketPair();
        return {
            socket: client,
            start: () => this.#relay.connectSocket(owner, { ...admission, channel }),
        };
    }

    close() {
        if (this.#closed) return;
        this.#closed = true;
        clearTimeout(this.#timer);
        this.#mirror?.close();
        this.#relay?.close();
        this.#fenced();
    }
}

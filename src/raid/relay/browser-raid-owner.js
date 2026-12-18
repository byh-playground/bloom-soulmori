import { RAID_MESH_CLOCK } from './relay-clock.js';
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
    #commandPort;

    constructor({
        send,
        onReady,
        commandPort,
        onFenced = () => {},
        clock = () => performance.now(),
    }) {
        this.#send = send;
        this.#commandPort = commandPort;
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
                commandPort: this.#commandPort,
                clock: this.#commandPort ? RAID_MESH_CLOCK : undefined,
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
        if (this.#opened && packet.type === 'raid-star-cutoff-request')
            return this.#closeAtCutover(packet);
        if (!this.#opened || packet.type !== 'raid-star-seat') return false;
        const reply = this.#relay.seatRequest(packet);
        return reply ? this.#send(reply) : false;
    }

    #closeAtCutover(packet) {
        if (packet.groupId !== this.#offer.groupId || typeof packet.nonce !== 'string')
            return false;
        const cutoff = this.#relay.pauseForCutover({ leave: packet.leave === true });
        if (!cutoff) return false;
        const lastSeal = this.#mirror.flushTerminal();
        if (!lastSeal) return false;
        void cutoff.capsule
            .then(async (capsule) => {
                const closure = {
                    type: 'raid-star-cutoff-closed',
                    groupId: packet.groupId,
                    epoch: packet.epoch,
                    nonce: packet.nonce,
                    through: cutoff.through,
                    lastSeal,
                };
                if (capsule) {
                    const hash = await crypto.subtle.digest(
                        'SHA-256',
                        new TextEncoder().encode(capsule.snapshot),
                    );
                    const snapshotHash = [...new Uint8Array(hash)]
                        .map((byte) => byte.toString(16).padStart(2, '0'))
                        .join('');
                    const withState = { ...closure, capsule, snapshotHash };
                    if (JSON.stringify(withState).length <= 68_000) {
                        this.#send(withState);
                        return;
                    }
                }
                this.#send(closure);
            })
            .catch(() => this.close());
        return true;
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
            ownerSocket: owner,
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

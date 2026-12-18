import { RaidRamSealMirror } from './raid-ram-seal-mirror.js';
import { RaidBrowserStarControl } from './raid-browser-star-control.js';
import { CHANNEL_JOIN_CLOSE_CODES } from '../src/vendor/gamekit/transport.js';
import * as gameServer from '../src/vendor/gamekit/game-server.js';
import { RAID_CHANNELS } from '../src/raid/network-settings.js';

const send = (socket, value) => {
    if (socket?.readyState !== 1 || socket.bufferedAmount > 256_000) return false;
    try {
        socket.send(JSON.stringify(value));
        return true;
    } catch {
        return false;
    }
};

export class RaidBrowserPreview {
    #core;
    #admissions = new Map();
    #sockets = new Map();
    #control;
    #owner = null;
    #first = null;
    #active = false;
    #mirror;
    #cutover;

    constructor(core, { cutoffQA = false } = {}) {
        this.#core = core;
        this.#control = new RaidBrowserStarControl({
            clock: () => performance.now(),
            makeToken: () => crypto.randomUUID(),
            leaseMs: 2500,
            readSeat: (socket) => this.#sockets.get(socket)?.id,
            socketForSeat: (id) =>
                [...this.#sockets.values()].find((seat) => seat.id === id)?.socket,
            send: (socket, packet) =>
                send(socket, { ...packet, channel: this.#sockets.get(socket)?.admission.channel }),
            onAssignment: (assignment) => {
                this.#active = assignment.host !== null;
                if (!this.#active) this.#owner = null;
                else
                    this.#mirror = new RaidRamSealMirror({
                        id: assignment.groupId,
                        epoch: assignment.epoch,
                    });
            },
        });
        // This opt-in preview has a source-built GameKit in isolated QA only.
        const Recovery = Reflect.get(gameServer, 'ExactRoomCutover');
        if (cutoffQA && typeof Recovery === 'function') {
            this.#cutover = new Recovery({
                now: () => performance.now(),
                nonce: () => crypto.randomUUID(),
                port: {
                    readOwner: () => this.#control.cutoverOwner(),
                    sendChallenge: (owner, challenge) =>
                        send(owner.socket, {
                            type: 'raid-star-cutoff-request',
                            groupId: challenge.roomId,
                            epoch: challenge.epoch,
                            nonce: challenge.nonce,
                        }),
                    proveTerminal: (_owner, closure) => {
                        if (!this.#mirror?.matchesTerminal(closure)) return null;
                        return { lastSeal: closure.lastSeal };
                    },
                    fenceOwner: (owner) => this.#control.fenceCutoverOwner(owner),
                    // The captured room/world/seat state has not yet been integrated.
                    // This preview cannot publish or accidentally create a replacement room.
                    prepareSuccessor: () => null,
                },
            });
        }
    }

    async reserve(options) {
        const admission = this.#active
            ? await this.#control.request('reserve', options)
            : await this.#core.reserve(options);
        if (!admission) return null;
        for (const [ticket, entry] of this.#admissions) {
            if (entry.expiresAt <= Date.now()) this.#admissions.delete(ticket);
        }
        this.#admissions.set(admission.ticket, {
            delegated: this.#active,
            expiresAt: Date.now() + RAID_CHANNELS.reservationMs,
        });
        return admission;
    }

    async occupancy() {
        if (!this.#active) return this.#core.occupancy();
        return (await this.#control.request('occupancy')) ?? { playing: 0, occupied: 30 };
    }

    #fallback(seat) {
        if (seat.started || this.#first !== seat) return;
        this.#control.disconnect(seat.socket);
        if (this.#active && this.#control.fallbackBeforeStart() === null) {
            seat.socket.close(1012, 'Browser authority unavailable');
            return;
        }
        this.#sockets.delete(seat.socket);
        this.#first = null;
        this.#core.connect(seat.socket, seat.admission);
    }

    #forwardEdge(seat, message) {
        if (
            ['raid-star-edge-ready', 'raid-star-edge-open'].includes(message.type) &&
            seat === this.#owner &&
            seat.started &&
            seat.epoch === message.epoch
        ) {
            const guest = [...this.#sockets.values()].find((entry) => entry.id === message.guest);
            if (guest && guest !== seat)
                send(guest.socket, {
                    type:
                        message.type === 'raid-star-edge-open'
                            ? 'raid-star-edge-open'
                            : 'raid-star-edge',
                    epoch: message.epoch,
                    host: seat.id,
                    guest: guest.id,
                });
            return true;
        }
        return false;
    }

    #receive(seat, data) {
        if (
            this.#sockets.get(seat.socket) !== seat ||
            typeof data !== 'string' ||
            data.length > 70_000
        )
            return;
        const message = JSON.parse(data);
        if (message.type === 'raid-star-fallback' && seat === this.#first && !this.#active) {
            this.#fallback(seat);
            return;
        }
        if (this.#cutover && message.type === 'raid-star-cutoff-test-request') {
            if (seat === this.#owner && this.#cutover.request())
                setTimeout(() => this.#cutover.expire(), 1000);
            return;
        }
        if (this.#cutover && message.type === 'raid-star-cutoff-closed') {
            const terminal = this.#cutover.accept(seat.socket, {
                ...message,
                roomId: message.groupId,
            });
            if (terminal) {
                const mirroredThrough = this.#mirror.freeze();
                send(seat.socket, {
                    type: 'raid-star-cutoff-proven',
                    epoch: terminal.epoch,
                    through: terminal.through,
                    mirroredThrough,
                });
                void this.#cutover.resume(terminal.epoch + 1).then((result) => {
                    for (const entry of this.#sockets.values())
                        send(entry.socket, {
                            type: 'raid-star-cutoff-outcome',
                            result: result.status,
                            epoch: terminal.epoch,
                            through: terminal.through,
                        });
                    seat.socket.close(1012, 'Browser authority paused');
                });
            }
            return;
        }
        if (this.#forwardEdge(seat, message)) return;
        if (message.type === 'raid-star-mirror' && seat === this.#owner && seat.started) {
            this.#mirror?.append(message);
            return;
        }
        if (this.#control.receive(seat.socket, message)) {
            if (message.type === 'raid-star-ready') this.#owner = seat;
            if (message.type === 'raid-star-started') {
                seat.started = true;
                seat.epoch = message.epoch;
            }
        }
    }

    #closeSeat(seat) {
        const { socket } = seat;
        this.#sockets.delete(socket);
        this.#control.disconnect(socket);
        if (this.#first !== seat) {
            if (this.#owner)
                send(this.#owner.socket, { type: 'raid-star-guest-closed', guest: seat.id });
            return;
        }
        if (this.#active) this.#control.fallbackBeforeStart();
        const mirroredThrough = this.#mirror?.freeze() ?? null;
        this.#first = null;
        this.#owner = null;
        for (const guest of this.#sockets.values()) {
            send(guest.socket, { type: 'raid-star-frozen', epoch: seat.epoch, mirroredThrough });
            guest.socket.close(1012, 'Browser owner ended');
        }
    }

    #bindSocket(seat) {
        const { socket } = seat;
        socket.addEventListener('message', ({ data }) => {
            try {
                this.#receive(seat, data);
            } catch {
                socket.close(1008, 'Invalid browser signaling');
            }
        });
        socket.addEventListener('close', () => this.#closeSeat(seat));
    }

    #delegateGuest(seat) {
        const { admission, socket } = seat;
        if (
            !send(this.#owner.socket, {
                type: 'raid-star-participant',
                epoch: this.#owner.epoch,
                guest: seat.id,
                admission,
            })
        )
            socket.close(1012, 'Browser owner unavailable');
    }

    connect(socket, admission) {
        if (admission.resume) {
            if (!this.#active && !this.#first) return this.#core.connect(socket, admission);
            // No source has proved the exact activated browser boundary yet. Do not
            // return invalid-session: the launcher would mistake that for a fresh room.
            socket.close(1012, 'Browser preview recovery not available');
            return;
        }
        const issued = this.#admissions.get(admission.ticket);
        if (!issued || issued.expiresAt <= Date.now()) {
            socket.close(
                CHANNEL_JOIN_CLOSE_CODES.invalidSession,
                'Browser preview admission expired',
            );
            return;
        }
        this.#admissions.delete(admission.ticket);
        const seats = this.#core.occupancy();
        if (!this.#active && this.#first) {
            // No WSS reducer may start while the exclusive browser offer is pending.
            socket.close(CHANNEL_JOIN_CLOSE_CODES.retryLater, 'Browser owner preparing');
            return;
        }
        if (!this.#active && (seats.playing > 0 || seats.occupied > 1)) {
            this.#core.connect(socket, admission);
            return;
        }
        if (this.#active && (!issued.delegated || !this.#owner)) {
            socket.close(CHANNEL_JOIN_CLOSE_CODES.retryLater, 'Browser owner preparing');
            return;
        }
        const seat = { id: crypto.randomUUID(), socket, admission };
        this.#sockets.set(socket, seat);
        this.#bindSocket(seat);
        if (this.#active) return this.#delegateGuest(seat);
        this.#first = seat;
        if (!this.#control.offer(socket, crypto.randomUUID())) this.#fallback(seat);
        else setTimeout(() => this.#fallback(seat), 1700);
    }
}

import { RaidPartyLeases } from './raid-party-leases.js';
import { RaidRamSealMirror } from './raid-ram-seal-mirror.js';
import { RaidBrowserStarControl } from './raid-browser-star-control.js';
import { CHANNEL_JOIN_CLOSE_CODES } from '../src/vendor/gamekit/transport.js';
import { createMeshIdentity, ExactRoomCutover } from '../src/vendor/gamekit/game-server.js';
import { RAID_CHANNELS } from '../src/raid/network-settings.js';
import { createRaidRelay } from '../src/raid/relay/relay-core.js';
import { RAID_RELAY_CLOCK } from '../src/raid/relay/relay-clock.js';

export class RaidBrowserPreview {
    #core;
    #admissions = new Map();
    #parties;
    #sockets = new Map();
    #control;
    #owner = null;
    #first = null;
    #active = false;
    #mirror;
    #cutover;
    #replacement;
    #leaving = false;
    #handoff;
    #meshEnabled;
    #meshIdentity;
    #meshScope;

    #send(socket, value) {
        if (socket?.readyState !== 1 || socket.bufferedAmount > 256_000) return false;
        try {
            socket.send(JSON.stringify(value));
            return true;
        } catch {
            return false;
        }
    }

    constructor(core, { handoff = false, mesh = false } = {}) {
        this.#handoff = handoff;
        this.#meshEnabled = mesh;
        this.#core = core;
        this.#parties = new RaidPartyLeases(core);
        this.#resetBrowserAuthority();
    }

    #resetBrowserAuthority() {
        this.#parties.reset();
        this.#admissions.clear();
        this.#active = this.#leaving = false;
        this.#owner = this.#first = this.#mirror = this.#meshIdentity = this.#meshScope = null;
        this.#control = new RaidBrowserStarControl({
            clock: () => performance.now(),
            makeToken: () => crypto.randomUUID(),
            leaseMs: 2500,
            readSeat: (socket) => this.#sockets.get(socket)?.id,
            socketForSeat: (id) =>
                [...this.#sockets.values()].find((seat) => seat.id === id)?.socket,
            send: (socket, packet) =>
                this.#send(socket, {
                    ...packet,
                    channel: this.#sockets.get(socket)?.admission.channel,
                    ...(packet.type === 'raid-star-offer' && this.#handoff && this.#cutover
                        ? { gracefulLeave: true }
                        : {}),
                }),
            onAssignment: (assignment) => {
                this.#active = assignment.host !== null;
                if (!this.#active) {
                    this.#owner = null;
                    this.#meshIdentity = this.#meshScope = null;
                } else {
                    this.#mirror = new RaidRamSealMirror({
                        id: assignment.groupId,
                        epoch: assignment.epoch,
                    });
                    if (this.#meshEnabled) this.#activateMesh(assignment);
                }
            },
        });
        if (this.#handoff)
            this.#cutover = new ExactRoomCutover({
                now: () => performance.now(),
                nonce: () => crypto.randomUUID(),
                port: this.#cutoverPort(),
            });
    }

    #activateMesh({ groupId, epoch }) {
        this.#meshScope = { roomId: groupId, epoch };
        this.#meshIdentity = createMeshIdentity({
            signalType: 'raid-mesh-signal',
            authority: () => this.#control.cutoverOwner(),
            roomId: groupId,
            authSeat: (socket) => {
                const candidate = this.#sockets.get(socket);
                return candidate?.started || candidate?.edgeOpen ? candidate.id : null;
            },
            socketForSeat: (id) =>
                [...this.#sockets.values()].find((seat) => seat.id === id)?.socket,
            send: this.#send.bind(this),
        });
    }

    #meshRoster() {
        for (const entry of this.#sockets.values())
            if (entry.started || entry.edgeOpen)
                this.#send(entry.socket, {
                    type: 'raid-mesh-roster',
                    ...this.#meshScope,
                    host: this.#owner?.id,
                    seats: this.#meshIdentity.snapshot(),
                    you: entry.id,
                });
    }

    #meshReceive(seat, message) {
        if (!this.#meshIdentity) return false;
        if (message.type === 'raid-mesh-bind') {
            if (this.#meshIdentity.bind(seat.socket, message)) {
                this.#meshRoster();
                const bound = [...this.#sockets.values()].find(
                    (entry) => entry.id === message.binding.controlSeat,
                );
                if (bound?.party) this.#parties.bound(bound);
            }
            return true;
        }
        if (message.type === 'raid-mesh-signal') {
            this.#meshIdentity.signal(seat.socket, message);
            return true;
        }
        return false;
    }

    #cutoverPort() {
        return {
            readOwner: () => this.#control.cutoverOwner(),
            sendChallenge: (owner, challenge) =>
                this.#send(owner.socket, {
                    type: 'raid-star-cutoff-request',
                    groupId: challenge.roomId,
                    epoch: challenge.epoch,
                    nonce: challenge.nonce,
                    leave: this.#leaving,
                }),
            proveTerminal: (_owner, closure) =>
                this.#mirror?.matchesTerminal(closure) && {
                    capsule: closure.capsule,
                    snapshotHash: closure.snapshotHash,
                },
            fenceOwner: (owner) => this.#control.fenceCutoverOwner(owner),
            prepareSuccessor: (boundary, epoch, proof, signal) =>
                this.#prepareSuccessor(boundary, epoch, proof, signal),
        };
    }

    async #prepareSuccessor(boundary, epoch, proof, signal) {
        if (!proof.capsule || !/^[0-9a-f]{64}$/.test(proof.snapshotHash ?? '')) return null;
        const core = createRaidRelay();
        try {
            await core.stageRecovery(boundary, epoch, proof.capsule, proof.snapshotHash);
            if (signal.aborted) throw Error('Cutover superseded');
            return {
                abort: () => core.close(),
                publish: () => {
                    if (this.#replacement || signal.aborted) return false;
                    this.#replacement = core;
                    const deadline = RAID_RELAY_CLOCK.schedule((due) => {
                        core.pulse(due);
                        if (core.occupancy().occupied) return;
                        deadline.stop();
                        core.close();
                        this.#replacement = null;
                        this.#resetBrowserAuthority();
                    });
                    return true;
                },
            };
        } catch {
            core.close();
            return null;
        }
    }

    #receiveCutover(seat, message) {
        if (!this.#cutover) return false;
        if (message.type === 'raid-star-owner-leaving') {
            if (seat === this.#owner) this.#ownerLeaving(seat);
            return true;
        }
        if (message.type !== 'raid-star-cutoff-closed') return false;
        const terminal = this.#cutover.accept(seat.socket, { ...message, roomId: message.groupId });
        if (terminal) this.#finishCutover(seat, terminal, message.snapshotHash);
        return true;
    }

    #ownerLeaving(seat) {
        if (
            !this.#handoff ||
            !seat.started ||
            ![...this.#sockets.values()].some(
                (entry) => entry !== seat && entry.edgeOpen && entry.socket.readyState === 1,
            )
        ) {
            this.#send(seat.socket, { type: 'raid-star-owner-leave-skipped' });
            return;
        }
        this.#leaving = true;
        const cutover = this.#cutover;
        if (cutover.request()) setTimeout(() => cutover.expire(), 1000);
        else this.#send(seat.socket, { type: 'raid-star-owner-leave-skipped' });
    }

    #finishCutover(seat, terminal, snapshotHash) {
        const mirroredThrough = this.#mirror.freeze();
        this.#send(seat.socket, {
            type: 'raid-star-cutoff-proven',
            epoch: terminal.epoch,
            through: terminal.through,
            mirroredThrough,
            snapshotHash,
        });
        void this.#cutover.resume(terminal.epoch + 1).then((result) => {
            for (const entry of this.#sockets.values())
                this.#send(entry.socket, {
                    type: 'raid-star-cutoff-outcome',
                    result: result.status,
                    epoch: terminal.epoch,
                    through: terminal.through,
                    snapshotHash,
                });
            seat.socket.close(1012, 'Browser authority paused');
            this.#retireOrphanedAuthority();
        });
    }

    async cancelParty(tickets) {
        return this.#parties.cancel(tickets);
    }

    #joinParty(socket, admission) {
        const party = this.#parties.get(admission.ticket);
        if (
            !party ||
            party.expiresAt <= Date.now() ||
            party.sockets.has(admission.ticket) ||
            party.control !== this.#control ||
            this.#replacement ||
            this.#leaving ||
            admission.resume
        ) {
            socket.close(CHANNEL_JOIN_CLOSE_CODES.invalidSession, 'Invalid party reservation');
            return;
        }
        const seat = { id: crypto.randomUUID(), socket, admission, party };
        party.sockets.set(admission.ticket, seat);
        socket.addEventListener(
            'close',
            () => {
                if (seat.party) void this.#parties.abort(seat.party);
            },
            { once: true },
        );
        if (party.sockets.size !== party.tickets.length) return;
        if ([...party.sockets.values()].some((s) => s.socket.readyState !== 1))
            return void this.#parties.abort(party);
        // The member at slot zero owns the room regardless of network arrival order.
        const first = party.sockets.get(party.tickets[0]);
        for (const ticket of party.tickets.slice(1)) this.#core.cancelReservation(ticket);
        this.#sockets.set(first.socket, first);
        this.#bindSocket(first);
        this.#first = first;
        if (!this.#control.offer(first.socket, crypto.randomUUID())) this.#parties.abort(party);
    }

    async #admitCompanions(party) {
        // The browser's own seat is already reserved. All companions need fresh
        // tickets from that browser's seat table, in the original slot order.
        try {
            const guests = party.tickets.slice(1);
            const grant =
                guests.length === 1
                    ? await party.control.request('reserve', {})
                    : await party.control.request('reserveParty', { partySize: guests.length });
            if (
                !grant ||
                this.#parties.get(party.tickets[0]) !== party ||
                this.#control !== party.control
            )
                return void this.#parties.abort(party);
            const tickets = guests.length === 1 ? [grant.ticket] : grant.tickets;
            for (const [index, ticket] of guests.entries()) {
                const seat = party.sockets.get(ticket);
                if (!seat.party || seat.socket.readyState !== 1)
                    return void this.#parties.abort(party);
                seat.admission = { ...seat.admission, ticket: tickets[index] };
                this.#sockets.set(seat.socket, seat);
                this.#bindSocket(seat);
                this.#delegateGuest(seat);
            }
        } catch {
            this.#parties.abort(party);
        }
    }

    async reserve(options) {
        if (this.#parties.exclusive) return null;
        if (options?.partySize !== undefined) {
            if (
                !this.#meshEnabled ||
                this.#replacement ||
                this.#leaving ||
                this.#active ||
                this.#first ||
                this.#core.occupancy().occupied
            )
                return null;
            return this.#parties.reserve(options, this.#control);
        }
        const control = this.#control;
        const admission = this.#active
            ? await (this.#replacement?.reserve(options) ??
                  (this.#replacement ? null : this.#control.request('reserve', options)))
            : await this.#core.reserve(options);
        if (!admission || control !== this.#control) return null;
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
        if (this.#replacement) return this.#replacement.occupancy();
        if (!this.#active) return this.#core.occupancy();
        return (await this.#control.request('occupancy')) ?? { playing: 0, occupied: 30 };
    }

    #fallback(seat) {
        if (seat.started || this.#first !== seat) return;
        if (seat.party) return void this.#parties.abort(seat.party);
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
            if (guest && guest !== seat) {
                if (message.type === 'raid-star-edge-open') guest.edgeOpen = true;
                this.#send(guest.socket, {
                    type:
                        message.type === 'raid-star-edge-open'
                            ? 'raid-star-edge-open'
                            : 'raid-star-edge',
                    epoch: message.epoch,
                    host: seat.id,
                    guest: guest.id,
                    channel: guest.admission.channel,
                });
            }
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
        if (this.#receiveCutover(seat, message) || this.#meshReceive(seat, message)) return;
        if (this.#forwardEdge(seat, message)) return;
        if (message.type === 'raid-star-mirror' && seat === this.#owner && seat.started) {
            this.#mirror?.append(message);
            return;
        }
        this.#handleAuthority(seat, message);
    }

    #handleAuthority(seat, message) {
        if (this.#control.receive(seat.socket, message)) {
            if (message.type === 'raid-star-ready') this.#owner = seat;
            if (message.type === 'raid-star-started') {
                seat.started = true;
                seat.epoch = message.epoch;
                if (seat.party && !seat.party.delegating) {
                    seat.party.delegating = true;
                    void this.#admitCompanions(seat.party);
                }
            }
        }
    }

    #retireOrphanedAuthority() {
        if (
            !this.#active ||
            this.#first ||
            this.#sockets.size ||
            this.#replacement ||
            this.#cutover?.phase === 'restoring'
        )
            return;
        // No browser authority or exact successor remains. Reuse channel capacity,
        // not the old combat state, identity, or reservation.
        this.#resetBrowserAuthority();
    }

    #closeSeat(seat) {
        const { socket } = seat;
        if (!this.#sockets.delete(socket)) return;
        if (this.#meshIdentity) {
            const binding = this.#meshIdentity
                .snapshot()
                .find((entry) => entry.controlSeat === seat.id);
            if (binding) this.#meshIdentity.unbind(socket, binding.connection);
        }
        this.#control.disconnect(socket);
        if (this.#meshIdentity) this.#meshRoster();
        if (this.#first !== seat) {
            if (this.#owner)
                this.#send(this.#owner.socket, { type: 'raid-star-guest-closed', guest: seat.id });
            this.#retireOrphanedAuthority();
            return;
        }
        // This core reservation was only the seed for the browser owner. The
        // browser used its own seats, never this core's live seat.
        this.#core.cancelReservation(seat.admission.ticket);
        if (this.#active) this.#control.fallbackBeforeStart();
        const mirroredThrough = this.#mirror?.freeze() ?? null;
        this.#first = null;
        this.#owner = null;
        for (const guest of this.#sockets.values()) {
            this.#send(guest.socket, {
                type: 'raid-star-frozen',
                epoch: seat.epoch,
                mirroredThrough,
            });
            guest.socket.close(1012, 'Browser owner ended');
        }
        this.#retireOrphanedAuthority();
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
            !this.#send(this.#owner.socket, {
                type: 'raid-star-participant',
                epoch: this.#owner.epoch,
                guest: seat.id,
                admission,
            })
        )
            socket.close(1012, 'Browser owner unavailable');
    }

    connect(socket, admission) {
        if (admission.party) return this.#joinParty(socket, admission);
        if (this.#parties.exclusive && !admission.resume) {
            socket.close(CHANNEL_JOIN_CLOSE_CODES.retryLater, 'Private raid');
            return;
        }
        if (this.#replacement) return this.#replacement.connect(socket, admission);
        if (admission.resume) {
            if (!this.#active && !this.#first) return this.#core.connect(socket, admission);
            // No source has proved the exact activated browser boundary yet. Do not
            // return invalid-session: the launcher would mistake that for a fresh room.
            socket.close(1012, 'Browser preview recovery not available');
            return;
        }
        this.#connectSingle(socket, admission);
    }

    #connectSingle(socket, admission) {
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
            this.#core.cancelReservation(admission.ticket);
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

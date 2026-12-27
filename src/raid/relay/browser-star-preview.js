import { BrowserRaidOwner } from './browser-raid-owner.js';
import { openMeshRtcPeer } from '../../vendor/gamekit/transport.js';
import { RAID_CHANNELS } from '../network-settings.js';
import { RaidCarrierPolicy } from './browser-raid-carrier-route.js';

class RtcAdmissionStartError extends Error {}

const OWNER_MESSAGES = new Set([
    'raid-star-offer',
    'raid-star-lease',
    'raid-star-seat',
    'raid-star-start-granted',
    'raid-star-cutoff-request',
]);

class BrowserStarPreview {
    #url;
    #signal;
    #control;
    #owner;
    #room;
    #offered;
    #timeout;
    #resolve;
    #reject;
    #connected;
    #guestSocket;
    #edgeOpen = false;
    #guestEdge;
    #guestAbort;
    #qualifiedAnswer = false;
    #done = false;
    #stopped = false;
    #waiters = new Set();
    #guests = new Map();
    #leave = null;
    #carrier;

    constructor(url, signal, descriptor, query) {
        this.#url = url;
        this.#signal = signal;
        this.#control = new WebSocket(url);
        this.#control.binaryType = 'arraybuffer';
        this.#carrier = descriptor.create?.({
            send: this.#send,
            localhost: ['127.0.0.1', 'localhost'].includes(url.hostname),
            broadcastToGuests: (bytes) => this.#broadcastToGuests(bytes),
            query,
        });
        this.#owner = new BrowserRaidOwner({
            send: this.#send,
            relayOptions: this.#carrier?.ownerRelay,
            onReady: (room) => this.#admitOwner(room),
            onFenced: () => this.#stop(new Error('Browser owner lease expired')),
        });
    }

    open() {
        const ready = new Promise((resolve, reject) => {
            this.#resolve = resolve;
            this.#reject = reject;
        });
        this.#control.addEventListener('message', ({ data }) => this.#receive(data));
        this.#control.addEventListener('close', () =>
            this.#stop(new Error('Preview signaling closed')),
        );
        this.#control.addEventListener('error', () =>
            this.#stop(new Error('Preview signaling unavailable')),
        );
        const abort = () => this.#stop(new Error('Preview canceled'));
        if (this.#signal?.aborted) abort();
        else this.#signal?.addEventListener('abort', abort, { once: true });
        if (!this.#done)
            this.#timeout = setTimeout(
                () =>
                    this.#stop(
                        this.#qualifiedAnswer &&
                            this.#control.readyState === WebSocket.OPEN &&
                            !this.#guestSocket
                            ? new RtcAdmissionStartError('Browser relay negotiation timed out')
                            : new Error('Browser relay admission timed out'),
                    ),
                10_000,
            );
        return ready;
    }

    #send = (packet) => {
        if (this.#control.readyState !== 1 || this.#control.bufferedAmount > 256_000) return false;
        this.#control.send(JSON.stringify(packet));
        return true;
    };

    #finish(target) {
        if (this.#done) return target.socket.close(1000, 'Preview superseded');
        this.#done = true;
        clearTimeout(this.#timeout);
        this.#connected = target.socket;
        this.#resolve(target);
    }

    #stop(error) {
        if (this.#stopped) return;
        this.#stopped = true;
        this.#finishLeave();
        clearTimeout(this.#timeout);
        this.#owner.close();
        this.#carrier?.close();
        for (const guest of this.#guests.values()) guest.abort.abort();
        // A direct relay welcome reuses the control WebSocket. Close it once
        // below; 1012 is reserved and cannot be sent by a browser WebSocket.
        if (this.#connected !== this.#control)
            this.#connected?.close(1012, 'Preview control closed');
        this.#guestAbort?.abort();
        this.#control.close();
        if (!this.#done) {
            this.#done = true;
            this.#reject(error);
        }
    }

    #broadcastToGuests(bytes) {
        for (const { socket, started } of this.#guests.values())
            if (started && socket?.readyState === 1) {
                try {
                    socket.send(bytes);
                } catch {
                    /* Guests can repair from the canonical host. */
                }
            }
    }

    #decorate(socket) {
        return this.#carrier?.decorate(socket) ?? socket;
    }

    #admitOwner(room) {
        const seat = this.#owner.openLocalSeat({ channel: this.#offered.channel });
        if (!seat) return this.#stop(new Error('Browser owner seat unavailable'));
        this.#room = room;
        this.#carrier?.trackSeat(seat.ownerSocket, this.#offered.host);
        this.#finish({
            ...seat,
            socket: this.#decorate(seat.socket),
            beforeVoluntaryLeave: () => this.#retireOwner(),
        });
    }

    #finishLeave() {
        if (!this.#leave) return;
        clearTimeout(this.#leave.timer);
        const { resolve } = this.#leave;
        this.#leave = null;
        resolve();
    }

    #retireOwner() {
        if (!this.#offered?.gracefulLeave || this.#stopped || this.#leave) return;
        return new Promise((resolve) => {
            const timer = setTimeout(() => this.#finishLeave(), 2200);
            this.#leave = { timer, resolve };
            if (!this.#send({ type: 'raid-star-owner-leaving', epoch: this.#offered.epoch }))
                this.#finishLeave();
        });
    }

    #dial(role, packet, signal) {
        const host = role === 'host';
        const local = ['127.0.0.1', 'localhost'].includes(this.#url.hostname);
        return openMeshRtcPeer({
            signalType: 'raid-star-signal',
            snapshotBytes: RAID_CHANNELS.snapshotBytes,
            id: host ? packet.host : packet.guest,
            epoch: packet.epoch,
            remoteId: host ? packet.guest : packet.host,
            initiator: !host,
            rtcConfig: local ? { iceServers: [] } : undefined,
            send: this.#send,
            subscribe: (callback) => {
                this.#waiters.add(callback);
                return () => this.#waiters.delete(callback);
            },
            signal,
        });
    }

    #admitGuest(packet) {
        if (!this.#room || this.#guests.has(packet.guest)) return;
        const abort = new AbortController();
        const guest = { abort, admission: packet.admission, started: false };
        this.#guests.set(packet.guest, guest);
        void this.#dial('host', { ...packet, host: this.#offered.host }, abort.signal)
            .then(({ socket }) => {
                const start = ({ data }) => {
                    if (data !== 'raid-star-link-ready') return;
                    socket.removeEventListener('message', start);
                    guest.started = true;
                    guest.socket = socket;
                    this.#carrier?.trackSeat(socket, packet.guest);
                    this.#room.connectSocket(socket, packet.admission);
                };
                socket.addEventListener('message', start);
                this.#send({
                    type: 'raid-star-edge-open',
                    guest: packet.guest,
                    epoch: packet.epoch,
                });
            })
            .catch(() => this.#closeGuest(packet.guest));
        this.#send({ type: 'raid-star-edge-ready', guest: packet.guest, epoch: packet.epoch });
    }

    #closeGuest(id) {
        const guest = this.#guests.get(id);
        if (!guest) return;
        this.#guests.delete(id);
        if (!guest.started) this.#room?.cancelReservation(guest.admission.ticket);
        guest.abort.abort();
    }

    #startGuestWhenReady() {
        if (this.#guestSocket && this.#edgeOpen && !this.#done)
            this.#finish({
                socket: this.#decorate(this.#guestSocket),
                start: () => this.#guestSocket.send('raid-star-link-ready'),
            });
    }

    #receiveOwner(packet) {
        if (packet.type === 'raid-star-offer') {
            if (typeof globalThis.RTCPeerConnection !== 'function') {
                this.#send({ type: 'raid-star-fallback' });
                return;
            }
            this.#offered = packet;
        }
        this.#owner.receive(packet);
    }

    #relaySignal(packet) {
        const edge = this.#guestEdge;
        if (
            edge &&
            packet.epoch === edge.epoch &&
            packet.from === edge.host &&
            packet.to === edge.guest &&
            packet.message?.type === 'answer' &&
            packet.message.description?.type === 'answer' &&
            typeof packet.message.description.sdp === 'string' &&
            packet.message.description.sdp.length > 0
        )
            this.#qualifiedAnswer = true;
        for (const receive of this.#waiters) receive(packet);
    }

    #startGuestDial(packet) {
        if (this.#guestEdge) return;
        this.#guestEdge = packet;
        this.#guestAbort = new AbortController();
        void this.#dial('guest', packet, this.#guestAbort.signal)
            .then(({ socket }) => {
                if (this.#stopped) return socket.close(1000, 'Browser admission canceled');
                this.#guestSocket = socket;
                this.#startGuestWhenReady();
            })
            .catch((error) => {
                // Control, SDP validation, and authorization errors are not transport fallback.
                const iceUnavailable =
                    this.#qualifiedAnswer &&
                    this.#control.readyState === WebSocket.OPEN &&
                    error.message === 'P2P connection failed; no automatic TURN fallback';
                this.#stop(
                    iceUnavailable
                        ? new RtcAdmissionStartError('Browser relay ICE failed', {
                              cause: error,
                          })
                        : error,
                );
            });
    }

    #receive(data) {
        if (typeof data !== 'string') return;
        const packet = JSON.parse(data);
        if (OWNER_MESSAGES.has(packet.type)) return this.#receiveOwner(packet);
        if (this.#carrier?.receiveControl(packet)) return;
        switch (packet.type) {
            case 'raid-star-owner-leave-skipped':
            case 'raid-star-cutoff-outcome':
                this.#finishLeave();
                break;
            case 'raid-star-signal':
                this.#relaySignal(packet);
                break;
            case 'raid-star-participant':
                this.#admitGuest(packet);
                break;
            case 'raid-star-guest-closed':
                this.#closeGuest(packet.guest);
                break;
            case 'raid-star-edge':
                this.#startGuestDial(packet);
                break;
            case 'raid-star-frozen':
                // Before link-ready no game ticket has reached an admitted owner seat.
                // The same-epoch server witness is not interchangeable with a generic 1012.
                if (!this.#done && this.#guestEdge && this.#guestEdge.epoch === packet.epoch)
                    this.#stop(new RtcAdmissionStartError('Browser owner ended before admission'));
                break;
            case 'raid-star-edge-open':
                this.#edgeOpen = true;
                this.#startGuestWhenReady();
                break;
            case 'welcome':
                if (!this.#done)
                    this.#finish({
                        socket: this.#control,
                        start: () =>
                            this.#control.dispatchEvent(new MessageEvent('message', { data })),
                    });
                break;
        }
    }
}

export class PreferredRaidSocket {
    static previewUrl({ healthUrl, tier, previousChannel, credentials, partySeat }, mode) {
        const url = new URL(healthUrl);
        url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
        url.pathname = url.pathname.replace(/\/health\/?$/u, '/multiplayer');
        url.search = new URLSearchParams({ tier: String(tier) }).toString();
        if (mode) url.searchParams.set('browserStar', mode);
        if (partySeat) {
            url.searchParams.set('partyChannel', partySeat.channel);
            url.searchParams.set('partyTicket', partySeat.ticket);
        } else if (credentials) {
            url.searchParams.set('channel', credentials.channel);
            url.searchParams.set('ticket', credentials.ticket);
        } else if (previousChannel) url.searchParams.set('previous', previousChannel);
        return url;
    }

    static openCarrier(options, signal, descriptor, query) {
        return new BrowserStarPreview(
            PreferredRaidSocket.previewUrl(options, descriptor.mode),
            signal,
            descriptor,
            query,
        ).open();
    }

    static async open(options, signal) {
        const query = new URLSearchParams(globalThis.location?.search);
        if (options.partySeat) {
            const mesh = new URLSearchParams({ browserStar: 'mesh' });
            return PreferredRaidSocket.openCarrier(
                options,
                signal,
                RaidCarrierPolicy.selectBrowserRaidCarrier(null, mesh),
                mesh,
            );
        }
        let carrier = RaidCarrierPolicy.selectBrowserRaidCarrier(options.credentials, query);
        for (;;) {
            try {
                return await PreferredRaidSocket.openCarrier(options, signal, carrier, query);
            } catch (error) {
                const next = RaidCarrierPolicy.nextFreshRaidCarrier(carrier, {
                    credentials: options.credentials,
                    signal,
                    error,
                    rtcFailure: RtcAdmissionStartError,
                });
                if (!next) throw error;
                carrier = next;
            }
        }
    }
}

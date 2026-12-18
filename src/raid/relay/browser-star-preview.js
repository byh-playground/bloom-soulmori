import { createMeshHostCommandPort } from './mesh-host-command-port.js';
import { MeshPreviewFleet } from './mesh-preview-fleet.js';
import { MeshPreviewSocket } from './mesh-preview-socket.js';
import { BrowserRaidOwner } from './browser-raid-owner.js';
import { openRaidRtcPeer } from './raid-rtc-peer.js';
import { isBrowserRaidChannel, raidTransportKind } from './raid-transport-route.js';

class RtcAdmissionStartError extends Error {}

const OWNER_MESSAGES = new Set([
    'raid-star-offer',
    'raid-star-lease',
    'raid-star-seat',
    'raid-star-start-granted',
    'raid-star-cutoff-request',
]);

function previewUrl({ healthUrl, tier, previousChannel, credentials }, mode) {
    const url = new URL(healthUrl);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    url.pathname = url.pathname.replace(/\/health\/?$/u, '/multiplayer');
    url.search = new URLSearchParams({ tier: String(tier) }).toString();
    if (mode) url.searchParams.set('browserStar', mode);
    if (credentials) {
        url.searchParams.set('channel', credentials.channel);
        url.searchParams.set('ticket', credentials.ticket);
    } else if (previousChannel) url.searchParams.set('previous', previousChannel);
    return url;
}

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
    #guestDialing = false;
    #done = false;
    #stopped = false;
    #waiters = new Set();
    #guests = new Map();
    #leave = null;
    #mesh;
    #meshSocket;
    #meshClock;
    #roster;
    #ownerSockets = new WeakMap();

    constructor(url, signal, { mesh = false, meshClock = false } = {}) {
        this.#url = url;
        this.#signal = signal;
        this.#meshClock = meshClock;
        this.#control = new WebSocket(url);
        this.#control.binaryType = 'arraybuffer';
        let commandPort;
        if (mesh) {
            commandPort = createMeshHostCommandPort({
                onSeat: (socket, info) => this.#bindMeshSeat(socket, info),
            });
            this.#mesh = new MeshPreviewFleet({
                send: this.#send,
                localhost: ['127.0.0.1', 'localhost'].includes(url.hostname),
                hostSend: (bytes) => this.#sendMeshOwner(bytes),
                receiveDirect: (binding, input) => this.#meshSocket?.trustDirect(binding, input),
            });
        }
        this.#owner = new BrowserRaidOwner({
            send: this.#send,
            commandPort,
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
                        this.#guestDialing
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
        this.#mesh?.close();
        for (const guest of this.#guests.values()) guest.abort.abort();
        this.#connected?.close(1012, 'Preview control closed');
        this.#control.close();
        if (!this.#done) {
            this.#done = true;
            this.#reject(error);
        }
    }

    #bindMeshSeat(socket, { group, playerId, playerIndex, activeAt, connection }) {
        const controlSeat = this.#ownerSockets.get(socket);
        if (!controlSeat) return;
        this.#send({
            type: 'raid-mesh-bind',
            roomId: group.id,
            epoch: group.epoch,
            binding: { controlSeat, playerId, index: playerIndex, activeAt, connection },
        });
    }

    #sendMeshOwner(bytes) {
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
        if (!this.#mesh) return socket;
        this.#meshSocket = new MeshPreviewSocket(socket, (input) => this.#mesh.publish(input), {
            authorityClock: this.#meshClock,
        });
        if (this.#roster) this.#meshSocket.bindRoster(this.#roster);
        return this.#meshSocket;
    }

    #admitOwner(room) {
        const seat = this.#owner.openLocalSeat({ channel: this.#offered.channel });
        if (!seat) return this.#stop(new Error('Browser owner seat unavailable'));
        this.#room = room;
        if (this.#mesh) this.#ownerSockets.set(seat.ownerSocket, this.#offered.host);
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
        return openRaidRtcPeer({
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
                    if (this.#mesh) this.#ownerSockets.set(socket, packet.guest);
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

    #receive(data) {
        if (typeof data !== 'string') return;
        const packet = JSON.parse(data);
        if (OWNER_MESSAGES.has(packet.type)) return this.#receiveOwner(packet);
        switch (packet.type) {
            case 'raid-star-owner-leave-skipped':
            case 'raid-star-cutoff-outcome':
                this.#finishLeave();
                break;
            case 'raid-mesh-roster':
                this.#roster = this.#mesh?.roster(packet);
                if (this.#roster) this.#meshSocket?.bindRoster(this.#roster);
                break;
            case 'raid-mesh-signal':
                this.#mesh?.signal(packet);
                break;
            case 'raid-star-signal':
                for (const receive of this.#waiters) receive(packet);
                break;
            case 'raid-star-participant':
                this.#admitGuest(packet);
                break;
            case 'raid-star-guest-closed':
                this.#closeGuest(packet.guest);
                break;
            case 'raid-star-edge':
                this.#guestDialing = true;
                void this.#dial('guest', packet, this.#signal)
                    .then(({ socket }) => {
                        this.#guestSocket = socket;
                        this.#startGuestWhenReady();
                    })
                    .catch((error) =>
                        this.#stop(
                            new RtcAdmissionStartError('Browser relay negotiation failed', {
                                cause: error,
                            }),
                        ),
                    );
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

function openCarrier(options, signal, mode) {
    return new BrowserStarPreview(previewUrl(options, mode), signal, {
        mesh: mode === 'mesh-preview',
        meshClock:
            mode === 'mesh-preview' &&
            new URLSearchParams(globalThis.location?.search).get('meshClock') === '1',
    }).open();
}

export async function openPreferredRaidSocket(options, signal) {
    const mesh = options.credentials
        ? raidTransportKind(options.credentials.channel) === 'mesh'
        : new URLSearchParams(globalThis.location?.search).get('browserStar') === 'mesh-preview';
    if (mesh) return openCarrier(options, signal, 'mesh-preview');

    if (options.credentials && !isBrowserRaidChannel(options.credentials.channel))
        return openCarrier(options, signal);
    try {
        return await openCarrier(options, signal, 'prefer');
    } catch (error) {
        // Only a fresh client that has not opened an RTC carrier may take a separate WSS route.
        if (options.credentials || signal?.aborted || !(error instanceof RtcAdmissionStartError))
            throw error;
        return openCarrier(options, signal);
    }
}

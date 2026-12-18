import { BrowserRaidOwner } from './browser-raid-owner.js';
import { openRaidRtcPeer } from './raid-rtc-peer.js';

const OWNER_MESSAGES = new Set([
    'raid-star-offer',
    'raid-star-lease',
    'raid-star-seat',
    'raid-star-start-granted',
    'raid-star-cutoff-request',
]);

function previewUrl({ healthUrl, tier, previousChannel, credentials }) {
    const url = new URL(healthUrl);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    url.pathname = url.pathname.replace(/\/health\/?$/u, '/multiplayer');
    url.search = new URLSearchParams({ tier: String(tier), browserStar: 'preview' }).toString();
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
    #done = false;
    #stopped = false;
    #waiters = new Set();
    #guests = new Map();
    #leave = null;

    constructor(url, signal) {
        this.#url = url;
        this.#signal = signal;
        this.#control = new WebSocket(url);
        this.#control.binaryType = 'arraybuffer';
        this.#owner = new BrowserRaidOwner({
            send: this.#send,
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
                () => this.#stop(new Error('Preview admission timed out')),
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
        for (const controller of this.#guests.values()) controller.abort();
        this.#connected?.close(1012, 'Preview control closed');
        this.#control.close();
        if (!this.#done) {
            this.#done = true;
            this.#reject(error);
        }
    }

    #admitOwner(room) {
        const seat = this.#owner.openLocalSeat({ channel: this.#offered.channel });
        if (!seat) return this.#stop(new Error('Browser owner seat unavailable'));
        this.#room = room;
        this.#finish({ ...seat, beforeVoluntaryLeave: () => this.#retireOwner() });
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
        this.#guests.set(packet.guest, abort);
        void this.#dial('host', { ...packet, host: this.#offered.host }, abort.signal)
            .then(({ socket }) => {
                const start = ({ data }) => {
                    if (data !== 'raid-star-link-ready') return;
                    socket.removeEventListener('message', start);
                    this.#room.connectSocket(socket, packet.admission);
                };
                socket.addEventListener('message', start);
                this.#send({
                    type: 'raid-star-edge-open',
                    guest: packet.guest,
                    epoch: packet.epoch,
                });
            })
            .catch(() => this.#guests.delete(packet.guest));
        this.#send({ type: 'raid-star-edge-ready', guest: packet.guest, epoch: packet.epoch });
    }

    #startGuestWhenReady() {
        if (this.#guestSocket && this.#edgeOpen && !this.#done)
            this.#finish({
                socket: this.#guestSocket,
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
            case 'raid-star-signal':
                for (const receive of this.#waiters) receive(packet);
                break;
            case 'raid-star-participant':
                this.#admitGuest(packet);
                break;
            case 'raid-star-guest-closed':
                this.#guests.get(packet.guest)?.abort();
                this.#guests.delete(packet.guest);
                break;
            case 'raid-star-edge':
                void this.#dial('guest', packet, this.#signal)
                    .then(({ socket }) => {
                        this.#guestSocket = socket;
                        this.#startGuestWhenReady();
                    })
                    .catch((error) => this.#stop(error));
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

// The public WSS entry never calls this opt-in preview path.
export function openBrowserStarPreview(options, signal) {
    return new BrowserStarPreview(previewUrl(options), signal).open();
}

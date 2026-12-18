import { BrowserRaidOwner } from './browser-raid-owner.js';
import { openRaidRtcPeer } from './raid-rtc-peer.js';

const ownerType = new Set([
    'raid-star-offer',
    'raid-star-lease',
    'raid-star-seat',
    'raid-star-start-granted',
]);
const JOIN_WAIT = 10_000;

// Called only by the separately configured browser-host preview entry.
export function openBrowserStarPreview({ healthUrl, tier, previousChannel, credentials }, signal) {
    const url = new URL(healthUrl);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    url.pathname = url.pathname.replace(/\/health\/?$/u, '/multiplayer');
    url.search = new URLSearchParams({ tier: String(tier), browserStar: 'preview' });
    if (credentials) {
        url.searchParams.set('channel', credentials.channel);
        url.searchParams.set('ticket', credentials.ticket);
    } else if (previousChannel) url.searchParams.set('previous', previousChannel);
    const control = new WebSocket(url);
    control.binaryType = 'arraybuffer';
    const waiters = new Set();
    const guests = new Map();
    let connected;
    let offered;
    let done = false;
    let stopped = false;
    let guestSocket;
    let edgeOpen = false;
    let timeout;
    let resolve, reject;
    const ready = new Promise((yes, no) => {
        resolve = yes;
        reject = no;
    });

    const send = (packet) => {
        if (control.readyState !== 1 || control.bufferedAmount > 256_000) return false;
        control.send(JSON.stringify(packet));
        return true;
    };
    function finish(target) {
        if (done) return target.socket.close(1000, 'Preview superseded');
        done = true;
        clearTimeout(timeout);
        connected = target.socket;
        resolve(target);
    }
    function stop(error) {
        if (stopped) return;
        stopped = true;
        clearTimeout(timeout);
        owner.close();
        for (const controller of guests.values()) controller.abort();
        connected?.close(1012, 'Preview control closed');
        control.close();
        if (!done) {
            done = true;
            reject(error);
        }
    }
    const owner = new BrowserRaidOwner({
        send,
        onReady(relay) {
            const seat = owner.openLocalSeat({ channel: offered.channel });
            if (!seat) return stop(new Error('Browser owner seat unavailable'));
            finish(seat);
            ownerRoom = relay;
        },
        onFenced: () => stop(new Error('Browser owner lease expired')),
    });
    let ownerRoom;
    function subscribe(callback) {
        waiters.add(callback);
        return () => waiters.delete(callback);
    }
    function dial(role, packet, abortSignal) {
        return openRaidRtcPeer({
            id: role === 'host' ? packet.host : packet.guest,
            epoch: packet.epoch,
            remoteId: role === 'host' ? packet.guest : packet.host,
            initiator: role !== 'host',
            rtcConfig: ['127.0.0.1', 'localhost'].includes(url.hostname)
                ? { iceServers: [] }
                : undefined,
            send,
            subscribe,
            signal: abortSignal,
        });
    }
    function admitGuest(packet) {
        if (!ownerRoom || guests.has(packet.guest)) return;
        const abort = new AbortController();
        guests.set(packet.guest, abort);
        void dial('host', { ...packet, host: offered.host }, abort.signal)
            .then(({ socket }) => {
                const start = ({ data }) => {
                    if (data !== 'raid-star-link-ready') return;
                    socket.removeEventListener('message', start);
                    ownerRoom.connectSocket(socket, packet.admission);
                };
                socket.addEventListener('message', start);
                send({ type: 'raid-star-edge-open', guest: packet.guest, epoch: packet.epoch });
            })
            .catch(() => guests.delete(packet.guest));
        // Signals may arrive as soon as the guest is notified.
        send({ type: 'raid-star-edge-ready', guest: packet.guest, epoch: packet.epoch });
    }
    function startGuestWhenReady() {
        if (guestSocket && edgeOpen)
            finish({ socket: guestSocket, start: () => guestSocket.send('raid-star-link-ready') });
    }
    control.addEventListener('message', ({ data }) => {
        if (typeof data !== 'string') return;
        const packet = JSON.parse(data);
        if (packet.type === 'raid-star-offer') {
            if (typeof globalThis.RTCPeerConnection !== 'function') {
                send({ type: 'raid-star-fallback' });
                return;
            }
            offered = packet;
        }
        if (ownerType.has(packet.type)) {
            owner.receive(packet);
        } else if (packet.type === 'raid-star-signal') {
            for (const receive of waiters) receive(packet);
        } else if (packet.type === 'raid-star-participant') {
            admitGuest(packet);
        } else if (packet.type === 'raid-star-guest-closed') {
            guests.get(packet.guest)?.abort();
            guests.delete(packet.guest);
        } else if (packet.type === 'raid-star-edge') {
            void dial('guest', packet, signal)
                .then(({ socket }) => {
                    guestSocket = socket;
                    startGuestWhenReady();
                })
                .catch(stop);
        } else if (packet.type === 'raid-star-edge-open') {
            edgeOpen = true;
            startGuestWhenReady();
        } else if (packet.type === 'welcome' && !done) {
            // The existing WSS owner won the fresh-room admission race.
            finish({
                socket: control,
                start: () => control.dispatchEvent(new MessageEvent('message', { data })),
            });
        }
    });
    control.addEventListener('close', () => stop(new Error('Preview signaling closed')));
    control.addEventListener('error', () => stop(new Error('Preview signaling unavailable')));
    if (signal?.aborted) stop(new Error('Preview canceled'));
    else
        signal?.addEventListener('abort', () => stop(new Error('Preview canceled')), {
            once: true,
        });
    if (!done)
        timeout = setTimeout(() => stop(new Error('Preview admission timed out')), JOIN_WAIT);
    return ready;
}

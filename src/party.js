import { RAID_COMPATIBILITY } from './raid/network-settings.js';

// One pending reply per phase. No seat or party secrets are persisted here.
export async function openParty({ healthUrl, party, maxTier, signal, onAbort }) {
    signal.throwIfAborted();
    const url = new URL('/party', healthUrl);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    const socket = new WebSocket(url);
    let pending,
        closed = false;
    const failure = () => new Error('파티가 함께 입장하지 못했어요.');
    const timer = setTimeout(() => stop(failure()), 42000);
    const abort = () => stop(signal.reason);
    function stop(error) {
        if (closed) return;
        closed = true;
        clearTimeout(timer);
        signal.removeEventListener('abort', abort);
        socket.close();
        pending?.reject(error ?? failure());
        pending = null;
        if (error && !signal.aborted) onAbort(error);
    }
    function request(type, expected, fields = {}) {
        if (closed || pending) return Promise.reject(failure());
        const reply = Promise.withResolvers();
        pending = { ...reply, expected };
        const send = () => {
            if (!closed) socket.send(JSON.stringify({ type, ...fields }));
        };
        if (socket.readyState === WebSocket.CONNECTING)
            socket.addEventListener('open', send, { once: true });
        else if (socket.readyState === WebSocket.OPEN) send();
        else stop(failure());
        return reply.promise;
    }
    signal.addEventListener('abort', abort, { once: true });
    socket.onerror = socket.onclose = () => stop(failure());
    socket.onmessage = ({ data }) => {
        if (closed) return;
        let packet;
        try {
            packet = JSON.parse(data);
        } catch {
            return stop(failure());
        }
        if (!pending || packet?.type !== pending.expected) return stop(failure());
        const { resolve } = pending;
        pending = null;
        if (packet.type === 'committed') stop();
        resolve(packet);
    };
    const { tier } = await request('join', 'tier', {
        ...RAID_COMPATIBILITY,
        key: party.key,
        slot: party.slot,
        size: party.size,
        maxTier,
    });
    if (!Number.isInteger(tier) || tier < 1 || tier > maxTier) {
        stop();
        throw failure();
    }
    return {
        tier,
        async reserve() {
            const { channel, ticket } = await request('ready', 'reserved');
            if (!ticket || !channel) {
                stop();
                throw failure();
            }
            return { channel, ticket };
        },
        admitted: () => request('admitted', 'committed'),
        close: () => stop(),
    };
}

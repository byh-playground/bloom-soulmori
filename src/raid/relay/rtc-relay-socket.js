import { RAID_CHANNELS } from '../network-settings.js';

const MAX_BYTES = RAID_CHANNELS.snapshotBytes * 2;
const CHUNK_BYTES = 12 * 1024;
const HEADER_BYTES = 5;
const TEXT = 1;
const BINARY = 2;
const CLOSE = 3;
const MORE = 128;
const ENCODER = new TextEncoder();
const DECODER = new TextDecoder('utf-8', { fatal: true });

// Keep the existing room's string/binary message contract over reliable ordered RTC.
export class RtcRelaySocket extends EventTarget {
    #channel;
    #incoming = null;
    #closed = false;
    binaryType = 'arraybuffer';

    constructor(channel) {
        super();
        if (!channel.ordered || channel.maxRetransmits != null || channel.maxPacketLifeTime != null)
            throw new TypeError('Raid relay requires an ordered, reliable data channel');
        this.#channel = channel;
        channel.binaryType = 'arraybuffer';
        channel.addEventListener('message', this.#receive);
        channel.addEventListener('close', this.#disconnect);
        channel.addEventListener('error', this.#disconnect);
    }

    get readyState() {
        if (this.#closed) return 3;
        return { connecting: 0, open: 1, closing: 2, closed: 3 }[this.#channel.readyState] ?? 3;
    }

    get bufferedAmount() {
        return this.#channel.bufferedAmount;
    }

    send(data) {
        if (typeof data === 'string') this.#write(TEXT, ENCODER.encode(data));
        else if (data instanceof Uint8Array) this.#write(BINARY, data);
        else if (data instanceof ArrayBuffer) this.#write(BINARY, new Uint8Array(data));
        else throw new TypeError('Unsupported raid relay frame');
    }

    #write(type, bytes) {
        const count = Math.max(1, Math.ceil(bytes.length / CHUNK_BYTES));
        if (this.readyState !== 1) throw new Error('Raid relay channel is not open');
        if (
            bytes.length > MAX_BYTES ||
            this.bufferedAmount + bytes.length + count * HEADER_BYTES > MAX_BYTES
        )
            throw new Error('Raid relay channel backpressure');
        for (let i = 0; i < count; i++) {
            const part = bytes.subarray(i * CHUNK_BYTES, (i + 1) * CHUNK_BYTES);
            const frame = new Uint8Array(HEADER_BYTES + part.length);
            frame[0] = type | (i + 1 < count ? MORE : 0);
            new DataView(frame.buffer).setUint32(1, bytes.length);
            frame.set(part, HEADER_BYTES);
            this.#channel.send(frame);
        }
    }

    #receive = ({ data }) => {
        try {
            const frame = new Uint8Array(data);
            if (frame.length < HEADER_BYTES || frame.length > CHUNK_BYTES + HEADER_BYTES)
                throw new Error('Invalid raid relay frame length');
            const type = frame[0] & ~MORE;
            const more = Boolean(frame[0] & MORE);
            const size = new DataView(frame.buffer).getUint32(1);
            if ((type !== TEXT && type !== BINARY && type !== CLOSE) || size > MAX_BYTES)
                throw new Error('Invalid raid relay frame header');
            const pending = (this.#incoming ??= { type, bytes: new Uint8Array(size), used: 0 });
            const part = frame.subarray(HEADER_BYTES);
            const end = pending.used + part.length;
            if (
                pending.type !== type ||
                pending.bytes.length !== size ||
                end > size ||
                more !== end < size ||
                (more && part.length !== CHUNK_BYTES)
            )
                throw new Error('Invalid raid relay continuation');
            pending.bytes.set(part, pending.used);
            pending.used = end;
            if (more) return;
            this.#incoming = null;
            if (type === CLOSE) {
                const { code, reason } = JSON.parse(DECODER.decode(pending.bytes));
                if (
                    !Number.isInteger(code) ||
                    code < 1000 ||
                    code > 4999 ||
                    typeof reason !== 'string' ||
                    reason.length > 120
                )
                    throw new Error('Invalid raid relay close frame');
                this.#finish(code, reason);
            } else {
                const message =
                    type === TEXT ? DECODER.decode(pending.bytes) : pending.bytes.buffer;
                this.dispatchEvent(new MessageEvent('message', { data: message }));
            }
        } catch {
            this.close(1008, 'Invalid raid relay frame');
        }
    };

    #disconnect = () => this.#finish(1006, '');

    close(code = 1000, reason = '') {
        if (this.#closed) return;
        try {
            this.#write(CLOSE, ENCODER.encode(JSON.stringify({ code, reason })));
        } catch {
            // Backpressure or a disconnected route can prevent a graceful close.
        }
        this.#finish(code, reason);
    }

    #finish(code, reason) {
        if (this.#closed) return;
        this.#closed = true;
        this.#incoming = null;
        this.#channel.removeEventListener('message', this.#receive);
        this.#channel.removeEventListener('close', this.#disconnect);
        this.#channel.removeEventListener('error', this.#disconnect);
        this.#channel.close();
        const event = new Event('close');
        Object.assign(event, { code, reason });
        // Match WebSocket's asynchronous close: never mutate seats from inside a seal broadcast.
        queueMicrotask(() => this.dispatchEvent(event));
    }
}

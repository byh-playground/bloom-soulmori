import { RAID_CHANNELS } from '../network-settings.js';

const LIMIT = 2 * RAID_CHANNELS.snapshotBytes;

class LocalRaidSocket extends EventTarget {
    #other;
    #state = 1;
    #bytes = 0;
    binaryType = 'arraybuffer';

    constructor(other) {
        super();
        this.#other = other;
    }

    get readyState() {
        return this.#state;
    }

    get bufferedAmount() {
        return this.#bytes;
    }

    send(data) {
        const other = this.#other();
        if (this.#state !== 1 || other.readyState !== 1)
            throw new Error('Local raid socket closed');
        const bytes = typeof data === 'string' ? data.length * 2 : data.byteLength;
        if (this.#bytes + bytes > LIMIT) throw new Error('Local raid socket backpressure');
        const packet =
            typeof data === 'string'
                ? data
                : data instanceof Uint8Array
                  ? data.slice().buffer
                  : data.slice(0);
        this.#bytes += bytes;
        queueMicrotask(() => {
            this.#bytes -= bytes;
            if (other.readyState === 1)
                other.dispatchEvent(new MessageEvent('message', { data: packet }));
        });
    }

    close(code = 1000, reason = '') {
        this.#closeSelf(code, reason);
        this.#other().#closeSelf(code, reason);
    }

    #closeSelf(code, reason) {
        if (this.#state === 3) return;
        this.#state = 3;
        const event = new Event('close');
        Object.assign(event, { code, reason });
        queueMicrotask(() => this.dispatchEvent(event));
    }
}

export function createLocalRaidSocketPair() {
    const client = new LocalRaidSocket(() => owner);
    const owner = new LocalRaidSocket(() => client);
    return { client, owner };
}

const MAX_PENDING = 12;
const MAX_FRAME = 32_000;

/** Copies sealed packets for optional recovery; never synchronizes with the game thread. */
export class RaidSealMirror {
    #queued = [];
    #timer;
    #closed = false;
    #last;
    #epoch;
    #send;
    #flush;
    constructor({ epoch, send }) {
        this.#epoch = epoch;
        this.#send = send;
        this.#flush = this.#drain.bind(this);
    }
    #drain() {
        this.#timer = undefined;
        const next = this.#queued;
        this.#queued = [];
        if (this.#closed || !next.length) return;
        try {
            const batches = next.map((bytes) => btoa(String.fromCharCode(...bytes)));
            if (!this.#send({ type: 'raid-star-mirror', epoch: this.#epoch, batches }))
                this.close();
        } catch {
            this.close();
        }
    }
    close() {
        this.#closed = true;
        clearTimeout(this.#timer);
        this.#queued = [];
    }
    append(bytes) {
        if (this.#closed) return;
        if (bytes.length > MAX_FRAME || this.#queued.length >= MAX_PENDING) return this.close();
        this.#last = bytes;
        this.#queued.push(bytes);
        this.#timer ??= setTimeout(this.#flush, 75);
    }
    flushTerminal() {
        if (this.#closed || !this.#last) return null;
        clearTimeout(this.#timer);
        this.#timer = undefined;
        try {
            for (const bytes of this.#queued) {
                const batch = btoa(String.fromCharCode(...bytes));
                if (!this.#send({ type: 'raid-star-mirror', epoch: this.#epoch, batches: [batch] }))
                    return this.close() ?? null;
            }
            this.#queued = [];
            return btoa(String.fromCharCode(...this.#last));
        } catch {
            this.close();
            return null;
        }
    }
}

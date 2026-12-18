const MAX_PENDING = 12;
const MAX_FRAME = 32_000;

/** Copies sealed packets for optional recovery; never synchronizes with the game thread. */
export function createRaidSealMirror({ epoch, send }) {
    let queued = [];
    let timer;
    let closed = false;
    const flush = () => {
        timer = undefined;
        const next = queued;
        queued = [];
        if (closed || !next.length) return;
        try {
            const batches = next.map((bytes) => btoa(String.fromCharCode(...bytes)));
            if (!send({ type: 'raid-star-mirror', epoch, batches })) close();
        } catch {
            close();
        }
    };
    function close() {
        closed = true;
        clearTimeout(timer);
        queued = [];
    }
    return {
        append(bytes) {
            if (closed) return;
            if (bytes.length > MAX_FRAME || queued.length >= MAX_PENDING) return close();
            queued.push(bytes);
            timer ??= setTimeout(flush, 75);
        },
        close,
    };
}

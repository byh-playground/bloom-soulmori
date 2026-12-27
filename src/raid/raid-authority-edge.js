import { RaidInputCodec } from './raid-input.js';
import { RaidCommandBatch } from './simulation/participant.js';

const UNSENT_EDGE_MAX_AGE_MS = 180;

// One authority input generation and held/edge queue belong to the live Worker session.
export class WorkerAuthorityInput {
    #generation = 0;
    #held;
    #pendingHeld;
    #pendingAuthorityEdge;
    #hidden;

    get generation() {
        return this.#generation;
    }

    get hasPendingEdge() {
        return Boolean(this.#pendingAuthorityEdge);
    }

    resetGeneration() {
        this.#held = null;
        this.#pendingHeld = this.#pendingAuthorityEdge = null;
        return ++this.#generation;
    }

    handleControls(online, { generation, held, edge }) {
        if (generation !== this.#generation || !online.ready || this.#hidden) return;
        if (!RaidCommandBatch.valid(held) || held[2] !== 0) return;
        this.#pendingHeld = held;
        const sentHeld = this.flushHeld(online);
        if (RaidCommandBatch.valid(edge) && edge[2] !== 0)
            this.processAuthorityEdge(online, edge, sentHeld);
    }

    flushHeld(online) {
        const payload = this.#pendingHeld;
        if (!payload || !online.ready) return false;
        const held = (payload[0] << 8) | payload[1];
        if (held !== this.#held && !online.submit(payload)) return false;
        this.#held = held;
        this.#pendingHeld = null;
        return true;
    }

    setHidden(online, hidden) {
        this.#hidden = hidden;
        // A background tab releases movement, not its raid seat.
        if (hidden) {
            this.#pendingAuthorityEdge = null;
            this.#pendingHeld = RaidInputCodec.neutral();
            this.flushHeld(online);
        }
    }

    // Only the opt-in clock path may defer a never-sent edge, at most one per seat.
    // The original authority protocol and all already-sent input are untouched.
    processAuthorityEdge(online, payload, sentHeld, now = performance.now()) {
        if (this.#pendingAuthorityEdge) this.retryAuthorityEdge(online, now);
        if (!this.#pendingAuthorityEdge && sentHeld && online.submit(payload)) return true;
        if (!online.connection.authorityClockActive) return false;
        this.#pendingAuthorityEdge ??= {
            payload: payload.slice(),
            expires: now + UNSENT_EDGE_MAX_AGE_MS,
        };
        return false;
    }

    retryAuthorityEdge(online, now = performance.now()) {
        const pending = this.#pendingAuthorityEdge;
        if (!pending) return false;
        if (this.#hidden || now >= pending.expires) {
            this.#pendingAuthorityEdge = null;
            return false;
        }
        if (this.#pendingHeld || !online.ready || !online.submit(pending.payload)) return false;
        this.#pendingAuthorityEdge = null;
        return true;
    }
}

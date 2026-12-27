import { time } from './rules.js';

// The presentation clock follows a sample and never grants authority or IDs.
export class RaidClock {
    #tick = 0;
    #ms = 0;
    get simTick() {
        return this.#tick;
    }
    get simTimeMs() {
        return this.#ms;
    }
    seek(tick) {
        this.#tick = tick;
        this.#ms = time.tickToMs(tick);
        return tick;
    }
}

// Only the authoritative world allocates identities and capture/restore sequence numbers.
export class RaidAuthorityClock extends RaidClock {
    #unit = 100;
    #cast = 0;
    get nextUnitId() {
        return this.#unit;
    }
    get castSequence() {
        return this.#cast;
    }
    advanceTick() {
        return this.seek(this.simTick + 1);
    }
    issueUnitId() {
        return this.#unit++;
    }
    nextCast() {
        return ++this.#cast;
    }
    restore({ simTick, nextUnitId, castSequence }) {
        this.seek(simTick);
        this.#unit = nextUnitId;
        this.#cast = castSequence;
    }
}

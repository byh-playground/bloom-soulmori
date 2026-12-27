import { RaidJoinError } from './entry.js';

// A reservation is a one-shot first dial. Reconnects use the actual seat's ticket.
class FirstPartySeat {
    #seat;
    #dial;
    constructor(seat, dial) {
        this.#seat = seat;
        this.#dial = dial;
    }
    open(packet, signal) {
        if (packet.credentials) return this.#dial(packet, signal);
        if (!this.#seat) throw new RaidJoinError('파티 예약이 만료됐어요.');
        const partySeat = this.#seat;
        this.#seat = null;
        return this.#dial({ ...packet, partySeat }, signal);
    }
    static async reserveSocket({ partyRun, openBrowserRaidSocket }) {
        if (!partyRun) return openBrowserRaidSocket;
        if (!openBrowserRaidSocket) throw new RaidJoinError('파티 레이드 연결이 필요합니다.');
        const seat = await partyRun.reserve();
        partyRun.signal.throwIfAborted();
        const first = new FirstPartySeat(seat, openBrowserRaidSocket);
        return first.open.bind(first);
    }
}
// The worker may synchronize and receive loot while its partner is still connecting.
// Only a committed pair may publish credentials, loot and visible controls.
export class ProjectedAdmission {
    #party;
    #admitted = Promise.withResolvers();
    #deferred = [];
    #waiting;
    #openSocket;
    constructor(party, openSocket) {
        this.#party = party;
        this.#waiting = Boolean(party);
        this.#openSocket = openSocket;
    }
    get openSocket() {
        return this.#openSocket;
    }
    get connected() {
        return this.#admitted.resolve;
    }
    static async prepare(config) {
        return new ProjectedAdmission(config.partyRun, await FirstPartySeat.reserveSocket(config));
    }
    fail(error) {
        if (this.#waiting) this.#party.abort(error);
        this.#admitted.reject(error);
    }
    hold(event) {
        if (!this.#waiting) return false;
        if (
            event.type === 'missed-round' ||
            event.type === 'terminal' ||
            (event.type === 'status' && event.failed)
        ) {
            this.fail(new RaidJoinError('파티 도전에 함께 입장할 수 없어요.'));
            return true;
        }
        if (
            event.type?.startsWith('record-') ||
            event.type === 'credentials' ||
            event.type === 'loot' ||
            (event.type === 'status' && event.ready)
        ) {
            this.#deferred.push(event);
            if (event.type === 'status') this.#admitted.resolve();
            return true;
        }
        return false;
    }
    async finish(onEvent) {
        if (!this.#party) return this.#admitted.promise;
        const { signal } = this.#party;
        const interrupt = () => this.#admitted.reject(signal.reason);
        signal.addEventListener('abort', interrupt, { once: true });
        try {
            if (signal.aborted) interrupt();
            await this.#admitted.promise;
            await this.#party.commit();
            this.#waiting = false;
            for (const event of this.#deferred) onEvent(event);
            this.#deferred.length = 0;
            this.#party.close();
        } finally {
            signal.removeEventListener('abort', interrupt);
        }
    }
}

import { RaidJoinError } from './entry.js';

// A reservation is a one-shot first dial. Reconnects use the actual seat's ticket.
async function reserveSocket({ partyRun, openBrowserRaidSocket }) {
    if (!partyRun) return openBrowserRaidSocket;
    if (!openBrowserRaidSocket) throw new RaidJoinError('파티 레이드 연결이 필요합니다.');
    let seat = await partyRun.reserve();
    partyRun.signal.throwIfAborted();
    return (packet, signal) => {
        if (packet.credentials) return openBrowserRaidSocket(packet, signal);
        if (!seat) throw new RaidJoinError('파티 예약이 만료됐어요.');
        const partySeat = seat;
        seat = null;
        return openBrowserRaidSocket({ ...packet, partySeat }, signal);
    };
}

// The worker may synchronize and receive loot while its partner is still connecting.
// Only a committed pair may publish credentials, loot and visible controls.
export async function prepareAdmission(config) {
    const { partyRun } = config;
    const openSocket = await reserveSocket(config);
    const admitted = Promise.withResolvers();
    const deferred = [];
    let waiting = Boolean(partyRun);
    function fail(error) {
        if (waiting) partyRun.abort(error);
        admitted.reject(error);
    }
    function hold(event) {
        if (!waiting) return false;
        if (
            event.type === 'missed-round' ||
            event.type === 'terminal' ||
            (event.type === 'status' && event.failed)
        ) {
            fail(new RaidJoinError('파티 도전에 함께 입장할 수 없어요.'));
            return true;
        }
        if (
            event.type?.startsWith('record-') ||
            event.type === 'credentials' ||
            event.type === 'loot' ||
            (event.type === 'status' && event.ready)
        ) {
            deferred.push(event);
            if (event.type === 'status') admitted.resolve();
            return true;
        }
        return false;
    }
    async function finish(onEvent) {
        if (!partyRun) return admitted.promise;
        const { signal } = partyRun;
        const interrupt = () => admitted.reject(signal.reason);
        signal.addEventListener('abort', interrupt, { once: true });
        try {
            if (signal.aborted) interrupt();
            await admitted.promise;
            await partyRun.commit();
            waiting = false;
            for (const event of deferred) onEvent(event);
            deferred.length = 0;
            partyRun.close();
        } finally {
            signal.removeEventListener('abort', interrupt);
        }
    }
    return { openSocket, connected: admitted.resolve, hold, finish, fail };
}

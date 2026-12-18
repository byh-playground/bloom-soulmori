const SIGNAL_LIMIT = 65_536;
const SIGNALS = new Set(['offer', 'answer', 'ice', 'bye']);

function belongsToStar(from, to, host, type) {
    if (from === to || (from !== host && to !== host)) return false;
    if (type === 'offer') return to === host;
    if (type === 'answer') return from === host;
    return true;
}

/** Use identifiers looked up from the existing authenticated channel admission, not supplied claims. */
export function createRaidStarSignalRouter({ owner, seatForSocket, socketForSeat, send }) {
    return (authenticatedSocket, request) => {
        const current = owner();
        const from = seatForSocket(authenticatedSocket);
        const message = request?.message;
        const type = message?.type;
        if (
            !current ||
            !from ||
            request?.epoch !== current.epoch ||
            !SIGNALS.has(type) ||
            typeof request.to !== 'string' ||
            !belongsToStar(from, request.to, current.host, type) ||
            JSON.stringify(message).length > SIGNAL_LIMIT
        )
            return false;
        const socket = socketForSeat(request.to);
        if (!socket) return false;
        return send(socket, {
            type: 'raid-star-signal',
            epoch: current.epoch,
            from,
            to: request.to,
            message,
        });
    };
}

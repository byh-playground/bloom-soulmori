/** Exposes bound actions and live enumerable projections without exposing connection internals. */
export class RaidConnectionPublicPort {
    constructor({
        controller,
        connection,
        ready,
        tick,
        confirmedTick,
        playerId,
        lastClose,
        ...actions
    }) {
        this.controller = controller;
        this.connection = connection;
        for (const [key, get] of Object.entries({
            ready,
            tick,
            confirmedTick,
            playerId,
            lastClose,
        }))
            Object.defineProperty(this, key, { get, enumerable: true });
        Object.assign(this, actions);
    }
}

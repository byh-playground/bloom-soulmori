// Cold diagnostic only. Preserve the requested game instant, not the final
// rendered frame: one GameKit advance can confirm several ticks at once.
export class WorkerCheckpointRequest {
    #id;
    #tick;
    #observed = null;
    constructor(id, tick) {
        this.#id = id;
        this.#tick = tick;
    }
    observe(tick, world) {
        if (tick === this.#tick) this.#observed = structuredClone(world.checkpoint());
    }
    restore(tick, world) {
        if (tick < this.#tick) this.#observed = null;
        this.observe(tick, world);
    }
    cancel() {
        return { type: 'checkpoint', id: this.#id, state: null };
    }
    settle(online) {
        if (online.confirmedTick < this.#tick) return null;
        const state = this.#observed ?? online.saveConfirmed();
        return {
            type: 'checkpoint',
            id: this.#id,
            state: state?.simTick === this.#tick ? state : null,
        };
    }
}

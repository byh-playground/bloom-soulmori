// One diagnostic owner per worker: request IDs, timeouts and snapshots are never simulation authority.
export class RaidWorkerDebug {
    #host;
    #stage;
    #state;
    #nextId = 0;
    #authorityClock;
    #pending = new Map();
    constructor({ host, stage, state }) {
        this.#host = host;
        this.#stage = stage;
        this.#state = state;
    }
    static attach(options) {
        if (!options.enabled) return () => {};
        const debug = new RaidWorkerDebug(options);
        window.__soulmoriMotion = () => ({ renderFrame: options.state.drawCount ?? 0 });
        window.__soulmoriWorkerView = debug;
        return debug.receive.bind(debug);
    }
    requestAuthorityClock() {
        return this.#host.send({ type: 'diagnostic' });
    }
    get authorityClock() {
        return this.#authorityClock;
    }
    get mode() {
        return this.#host.mode;
    }
    get tick() {
        return this.#stage.clock.simTick;
    }
    get confirmedTick() {
        return this.#state.confirmedTick ?? 0;
    }
    get playerId() {
        return this.#state.playerId;
    }
    get ready() {
        return Boolean(this.#state.ready);
    }
    get player() {
        const local = this.#stage.hud.readPlayer();
        const actor = this.#stage.actorView.archer(local?.id);
        return (
            actor && {
                position: actor.root.position.toArray(),
                phase: local.participant.phase,
                participant: { x: local.participant.x, y: local.participant.y },
                dashRemaining: actor.dashRemaining,
                lastShotScatter: actor.lastShotScatter,
            }
        );
    }
    capture(tick) {
        return new Promise((resolve) => {
            const id = ++this.#nextId;
            const timer = setTimeout(() => {
                this.#pending.delete(id);
                resolve(null);
            }, 15000);
            this.#pending.set(id, (checkpoint) => {
                clearTimeout(timer);
                this.#pending.delete(id);
                resolve(checkpoint ? { tick: checkpoint.simTick, state: checkpoint } : null);
            });
            if (!this.#host.send({ type: 'checkpoint', id, tick })) this.#pending.get(id)?.(null);
        });
    }
    receive(event) {
        if (event.type === 'diagnostic') this.#authorityClock = event.authorityClock;
        if (event.type === 'checkpoint') this.#pending.get(event.id)?.(event.state);
    }
}

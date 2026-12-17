// QA asks for one exact checkpoint at a time, never streams checkpoint state.
export function createRaidWorkerDebug({ host, stage, state, enabled }) {
    if (!enabled) return () => {};
    let nextId = 0;
    let authority;
    let status;
    const pending = new Map();
    window.__soulmoriMotion = () => ({ renderFrame: state.drawCount ?? 0 });
    window.__soulmoriWorkerView = {
        get status() {
            return status;
        },
        get authority() {
            return authority;
        },
        get mode() {
            return host.mode;
        },
        get tick() {
            return stage.clock.simTick;
        },
        get confirmedTick() {
            return state.confirmedTick ?? 0;
        },
        get playerId() {
            return state.playerId;
        },
        get ready() {
            return Boolean(state.ready);
        },
        get player() {
            const local = stage.hud.readPlayer();
            const actor = stage.actorView.archer(local?.id);
            return (
                actor && {
                    position: actor.root.position.toArray(),
                    phase: local.participant.phase,
                    participant: { x: local.participant.x, y: local.participant.y },
                    dashRemaining: actor.dashRemaining,
                    lastShotScatter: actor.lastShotScatter,
                }
            );
        },
        capture(tick) {
            return new Promise((resolve) => {
                const id = ++nextId;
                const timer = setTimeout(() => {
                    pending.delete(id);
                    resolve(null);
                }, 15000);
                pending.set(id, (checkpoint) => {
                    clearTimeout(timer);
                    pending.delete(id);
                    resolve(checkpoint ? { tick: checkpoint.simTick, state: checkpoint } : null);
                });
                if (!host.send({ type: 'checkpoint', id, tick })) pending.get(id)?.(null);
            });
        },
    };
    return (event) => {
        if (event.type === 'status') status = { text: event.status, failed: Boolean(event.failed) };
        if (event.type === 'raid-host-window-state') {
            const { group, standbyId, nextTick } = event.state;
            authority = {
                roomId: group.id,
                epoch: group.epoch,
                hostId: group.hostId,
                hostKind: group.hostKind,
                standbyId,
                nextTick,
            };
        }
        if (event.type === 'checkpoint') pending.get(event.id)?.(event.state);
    };
}

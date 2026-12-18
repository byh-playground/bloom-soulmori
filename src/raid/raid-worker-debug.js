function checkpointRequests(post) {
    let id = 0;
    const pending = new Map();
    return {
        request(message, fallback, timeout) {
            const requestId = ++id;
            return new Promise((resolve) => {
                const timer = setTimeout(() => pending.get(requestId)?.(fallback), timeout);
                pending.set(requestId, (value) => {
                    clearTimeout(timer);
                    pending.delete(requestId);
                    resolve(value ?? fallback);
                });
                if (!post({ ...message, id: requestId })) pending.get(requestId)?.(fallback);
            });
        },
        receive: (requestId, value) => pending.get(requestId)?.(value),
    };
}

// Checkpoints are produced only on explicit QA requests.
export function createRaidWorkerDebug({ host, stage, state, enabled, readyPeers }) {
    if (!enabled) return () => {};
    let authority;
    let status;
    const checkpoints = checkpointRequests((message) => host.send(message));
    window.__soulmoriMotion = () => ({ renderFrame: state.drawCount ?? 0 });
    window.__soulmoriWorkerView = {
        get rtcPeers() {
            return readyPeers?.() ?? [];
        },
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
        networkSample: () => checkpoints.request({ type: 'diagnostic' }, null, 800),
        captureWindow: (from, limit) =>
            checkpoints.request({ type: 'checkpoint-window', from, limit }, [], 6000),
        async capture(tick) {
            const point = await checkpoints.request({ type: 'checkpoint', tick }, null, 15000);
            return point ? { tick: point.simTick, state: point } : null;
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
        if (event.type === 'diagnostic' && event.id) checkpoints.receive(event.id, event);
        if (event.type === 'checkpoint-window') checkpoints.receive(event.id, event.samples);
        if (event.type === 'checkpoint') checkpoints.receive(event.id, event.state);
    };
}

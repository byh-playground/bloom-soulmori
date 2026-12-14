import { FramePacer } from '../vendor/gamekit/simloop.js';

export function createRaidPresentationFeed(actors, visualCorrections, readRoomKey) {
    let presentation;
    let revision = 0;
    let sequence = 0;
    let correction = null;
    let lastRoomKey = null;
    function capture(online, now, reason) {
        const roomKey = readRoomKey();
        const changedRoom = roomKey !== lastRoomKey;
        if (changedRoom) {
            lastRoomKey = roomKey;
            revision++;
            sequence = 0;
            visualCorrections.resetVisualCorrections();
        }
        // A new presentation revision snaps every pose. Within the same room a
        // reconciliation keeps live actor identities and their reusable sample buffers.
        const reset = changedRoom || Boolean(reason);
        if (reset && (changedRoom || reason !== 'reconciled')) actors.registry.reset();
        online.controller.capturePresentation(
            presentation,
            {
                revision,
                sequence: sequence++,
                timeMs: online.tick * online.controller.settings.tickMs,
                mode: reset ? 'reset' : 'continuous',
                entities: actors.capture(),
            },
            now,
            online.connection,
        );
    }
    return {
        reset(online) {
            revision++;
            sequence = 0;
            presentation = online.controller.createPresentation();
            capture(online, performance.now(), 'start');
            correction = null;
        },
        correct(reason) {
            revision++;
            sequence = 0;
            correction = reason;
        },
        applied(online, now, updateRaidHud) {
            // Skip display-only poses while replaying behind the load overlay.
            if (!online.ready && online.connection.confirmedBacklog > 6) return;
            updateRaidHud(!correction);
            capture(online, now, correction);
            correction = null;
        },
        read(online, now) {
            return (
                presentation &&
                online.controller.readPresentation(presentation, now, online.connection)
            );
        },
    };
}

export function updateOnlineBadge(online, now) {
    online.controller.updateBadge({
        now,
        connection: online.connection,
        visible: true,
        locale: 'ko',
    });
}

function captureOnlineDebug(online, { getPlayerId, makeCheckpoint }) {
    let requestedTick = -1;
    let capturedCheckpoint = null;
    window.__soulmoriOnline = {
        get tick() {
            return online.tick;
        },
        get ready() {
            return online.ready;
        },
        get playerId() {
            return getPlayerId();
        },
        checkpoint: () => online.saveConfirmed(),
        predictedCheckpoint: makeCheckpoint,
        get confirmedTick() {
            return online.confirmedTick;
        },
        get lastClose() {
            return online.lastClose;
        },
        suspend: () => online.suspend(),
        captureAt(tick) {
            if (!Number.isSafeInteger(tick) || tick <= online.tick)
                throw Error('Invalid capture tick');
            requestedTick = tick;
            capturedCheckpoint = null;
        },
        get capturedCheckpoint() {
            return capturedCheckpoint;
        },
        disconnect: () => online.close(),
    };

    return function capture() {
        if (requestedTick === online.confirmedTick) {
            capturedCheckpoint = online.saveConfirmed();
            requestedTick = -1;
        }
    };
}

function paintOnlineFrame(online, feed, now, paintActors) {
    const viewFrame = feed.read(online, now);
    paintActors(now, viewFrame);
    updateOnlineBadge(online, now);
    if (viewFrame)
        online.controller.noteRendered({
            now,
            frame: viewFrame,
            appliedTick: online.tick,
            elapsedMs: online.tick * online.controller.settings.tickMs,
            connection: online.connection,
        });
}

export function startRaidOnlineFrames(online, feed, options) {
    const { minHz, updateRaidHud, paintFinale, paintActors, debug } = options;
    const paintOnline = new FramePacer({ minHz });
    const captureDebug = debug ? captureOnlineDebug(online, options) : null;
    function frame(now) {
        if (online.connection.ended) return;
        online.advance(now, () => feed.applied(online, now, updateRaidHud));
        captureDebug?.();
        if (online.ready && paintOnline.accept(now) && !paintFinale(now)) {
            paintOnlineFrame(online, feed, now, paintActors);
        }
        requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
}

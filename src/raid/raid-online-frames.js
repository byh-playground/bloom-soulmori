import { FramePacer } from '../vendor/gamekit/simloop.js';

export class RaidPresentationFeed {
    #actors;
    #visualCorrections;
    #readRoomKey;
    #presentation;
    #revision = 0;
    #sequence = 0;
    #correction = null;
    #lastRoomKey = null;
    constructor(actors, visualCorrections, readRoomKey) {
        this.#actors = actors;
        this.#visualCorrections = visualCorrections;
        this.#readRoomKey = readRoomKey;
    }
    #capture(online, now, reason) {
        const roomKey = this.#readRoomKey();
        const changedRoom = roomKey !== this.#lastRoomKey;
        if (changedRoom) {
            this.#lastRoomKey = roomKey;
            this.#revision++;
            this.#sequence = 0;
            this.#visualCorrections.resetVisualCorrections();
        }
        // A new presentation revision snaps every pose. Within the same room a
        // reconciliation keeps live actor identities and their reusable sample buffers.
        const reset = changedRoom || Boolean(reason);
        if (reset && (changedRoom || reason !== 'reconciled')) this.#actors.registry.reset();
        online.controller.capturePresentation(
            this.#presentation,
            {
                revision: this.#revision,
                sequence: this.#sequence++,
                timeMs: online.tick * online.controller.settings.tickMs,
                mode: reset ? 'reset' : 'continuous',
                entities: this.#actors.capture(),
            },
            now,
            online.connection,
        );
    }
    reset(online) {
        this.#revision++;
        this.#sequence = 0;
        this.#presentation = online.controller.createPresentation();
        this.#capture(online, performance.now(), 'start');
        this.#correction = null;
    }
    correct(reason) {
        this.#revision++;
        this.#sequence = 0;
        this.#correction = reason;
    }
    applied(online, now, updateRaidHud) {
        // Skip display-only poses while replaying behind the load overlay.
        if (!online.ready && online.connection.confirmedBacklog > 6) return;
        updateRaidHud(!this.#correction);
        this.#capture(online, now, this.#correction);
        this.#correction = null;
    }
    read(online, now) {
        return (
            this.#presentation &&
            online.controller.readPresentation(this.#presentation, now, online.connection)
        );
    }
}

export class OnlineBadge {
    static update(online, now) {
        online.controller.updateBadge({
            now,
            connection: online.connection,
            visible: true,
            locale: 'ko',
        });
    }
}
class OnlineDebugCapture {
    #requestedTick = -1;
    #capturedCheckpoint = null;
    #online;
    constructor(online, { getPlayerId, makeCheckpoint }) {
        this.#online = online;
        const owner = this;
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
                owner.#requestedTick = tick;
                owner.#capturedCheckpoint = null;
            },
            get capturedCheckpoint() {
                return owner.#capturedCheckpoint;
            },
            disconnect: () => online.close(),
        };
    }
    capture() {
        const online = this.#online;
        if (this.#requestedTick === online.confirmedTick) {
            this.#capturedCheckpoint = online.saveConfirmed();
            this.#requestedTick = -1;
        }
    }
}

export class RaidOnlineFrames {
    #ports;
    #pacer;
    #debug;
    #boundFrame;
    #paintOnlineFrame(online, feed, now, paintActors) {
        const viewFrame = feed.read(online, now);
        paintActors(now, viewFrame);
        OnlineBadge.update(online, now);
        if (viewFrame)
            online.controller.noteRendered({
                now,
                frame: viewFrame,
                appliedTick: online.tick,
                elapsedMs: online.tick * online.controller.settings.tickMs,
                connection: online.connection,
            });
    }

    constructor(online, feed, options) {
        this.#ports = { online, feed, options };
        this.#pacer = new FramePacer({ minHz: options.minHz });
        this.#debug = options.debug ? new OnlineDebugCapture(online, options) : null;
        this.#boundFrame = this.#frame.bind(this);
    }
    #frame(now) {
        const { online, feed, options } = this.#ports;
        const { updateRaidHud, paintFinale, paintActors } = options;
        if (online.connection.ended) return;
        online.advance(now, () => feed.applied(online, now, updateRaidHud));
        this.#debug?.capture();
        if (online.ready && this.#pacer.accept(now) && !paintFinale(now)) {
            this.#paintOnlineFrame(online, feed, now, paintActors);
        }
        requestAnimationFrame(this.#boundFrame);
    }
    start() {
        requestAnimationFrame(this.#boundFrame);
    }
}

export const updateOnlineBadge = OnlineBadge.update;
export function createRaidPresentationFeed(...args) {
    return new RaidPresentationFeed(...args);
}
export function startRaidOnlineFrames(...args) {
    return new RaidOnlineFrames(...args).start();
}

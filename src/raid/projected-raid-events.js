import { ProjectedLifeFeedback } from './projected-life.js';
import * as THREE from '../vendor/three/three.module.js';
import { FramePacer } from '../vendor/gamekit/simloop.js';
import { RaidRecoveryCard } from '../ui/online-raid-ui.js';
import { RaidJoinError, RaidSessionInvalidError, raidSessions } from './entry.js';

// Presentation lifecycle and one authoritative mailbox for scene/feedback epochs.
export class ProjectedRaidState {
    #closed = false;
    #epoch = -1;
    #pendingFeedback = [];
    #confirmedLoot = { receipts: [], firstRoom: false };
    #ready;
    #generation;
    #roomKey;
    #playerId;
    #confirmedTick;
    #frameEpoch;
    #drawCount = 0;
    get closed() {
        return this.#closed;
    }
    get epoch() {
        return this.#epoch;
    }
    get ready() {
        return this.#ready;
    }
    get generation() {
        return this.#generation;
    }
    get roomKey() {
        return this.#roomKey;
    }
    get playerId() {
        return this.#playerId;
    }
    get confirmedTick() {
        return this.#confirmedTick;
    }
    get drawCount() {
        return this.#drawCount;
    }
    get confirmedLoot() {
        return this.#confirmedLoot;
    }
    close() {
        if (this.#closed) return false;
        this.#closed = true;
        return true;
    }
    admit(generation, ready) {
        this.#generation = generation;
        this.#ready = ready;
    }
    setPlayerId(id) {
        this.#playerId = id;
    }
    setLoot(loot) {
        this.#confirmedLoot = loot;
    }
    setScene(epoch, roomKey) {
        this.#pendingFeedback.length = 0;
        this.#epoch = epoch;
        this.#roomKey = roomKey;
    }
    enqueueFeedback(event) {
        this.#pendingFeedback.push(event);
    }
    acceptFrame(confirmedTick) {
        this.#frameEpoch = this.#epoch;
        this.#confirmedTick = confirmedTick;
    }
    noteDraw() {
        this.#drawCount++;
    }
    flushFeedback(tick, emit) {
        for (let i = 0; i < this.#pendingFeedback.length;) {
            const effect = this.#pendingFeedback[i];
            if (this.#frameEpoch !== this.#epoch || effect.tick > tick) {
                i++;
                continue;
            }
            this.#pendingFeedback.splice(i, 1);
            emit(effect);
        }
    }
}

export class ProjectedFeedback {
    #stage;
    #foundation;
    constructor(stage, foundation) {
        this.#stage = stage;
        this.#foundation = foundation;
    }
    #receiveFx(event, visual, foundation) {
        const { kind, data } = event;
        if (kind === 'audio') foundation.cue(data[0]);
        else if (kind === 'shake') visual.triggerShake(data[0]);
        else {
            const [point, ...args] = data;
            const origin = new THREE.Vector3(...point);
            if (kind === 'debris') visual.spawnDebris(origin, ...args);
            else if (kind === 'comic') visual.spawnComicText(origin, ...args);
            else if (kind === 'shockwave') visual.spawnShockwaveRing(origin, ...args);
            else if (kind === 'boss-impact') visual.spawnBossImpact(origin, ...args);
        }
    }

    receive(event) {
        const stage = this.#stage,
            foundation = this.#foundation;
        const { kind, data } = event;
        const { encounter, actorView, painting, visual } = stage;
        switch (kind) {
            case 'stuck-arrow':
                painting.impactArrow(...data);
                break;
            case 'flash': {
                const [source, id, part, duration] = data;
                const bossPart =
                    part === 'chestMain' ? encounter.chestMain : encounter.boss.coreMesh;
                const node = source === 'boss' ? bossPart : actorView.archer(id)?.[part];
                if (node) visual.flashMesh(node, duration);
                break;
            }
            case 'fall':
            case 'rescue':
                ProjectedLifeFeedback.apply(event, stage);
                break;
            default:
                this.#receiveFx(event, visual, foundation);
        }
    }
}
export class ProjectedEventConsumer {
    #ports;
    #feedback;
    constructor(ports, feedback) {
        this.#ports = ports;
        this.#feedback = feedback;
    }
    #applySceneEvent(event, { hud, actorView, painting, bossView, state }) {
        if (state.epoch !== event.epoch) return;
        if (event.type === 'hud') {
            actorView.setLocalActor(event.state.player.id);
            hud.update(event);
        } else if (event.type === 'drops') {
            hud.setDrops(event.drops);
            painting.setDrops(event);
        } else if (event.type === 'trap') actorView.drawTrap(event.frame);
        else if (event.type === 'boss-view') bossView.receive(event);
        else if (event.type === 'fx') {
            if (event.kind === 'fall' || event.kind === 'rescue') state.enqueueFeedback(event);
            else this.#feedback.receive(event);
        }
    }

    #applyAdmission(
        event,
        { state, foundation, controls, hud, emotes, connected, options, badge },
    ) {
        state.admit(event.generation, event.ready);
        foundation.markReady(event.ready);
        controls.setWorkerAdmission({ generation: event.generation, ready: event.ready });
        hud.setReady(event.ready);
        badge.setReady(event.ready);
        document.getElementById('raid-mode').textContent = event.status;
        foundation.loading.hidden = event.ready;
        if (event.ready) {
            emotes.enableEmotes();
            connected();
        } else {
            foundation.emoteLifecycle?.current?.setConnected(false);
            new RaidRecoveryCard(
                foundation.loading,
                event.status,
                event.failed,
                () => options.routeTo('/', true),
                options.abandonDisconnectedRaid,
            ).showRaidRecovery();
        }
    }

    #changeScene(event, { actorView, state, bossView, painting }) {
        if (actorView.setScene(event)) {
            if (state.roomKey !== event.roomKey) {
                bossView.reset();
                painting.clearRoomEffects();
            }
            state.setScene(event.epoch, event.roomKey);
        }
    }

    receive(event) {
        const {
            options,
            stage,
            foundation,
            controls,
            result,
            state,
            connected,
            fail,
            emotes,
            badge,
        } = this.#ports;
        const { hud, actorView, painting, bossView } = stage;
        const healthUrl = options.onlineConfig.healthUrl;

        if (event.type?.startsWith('record-')) return options.usage?.receive(event);
        switch (event.type) {
            case 'status':
                this.#applyAdmission(event, {
                    state,
                    foundation,
                    controls,
                    hud,
                    emotes,
                    connected,
                    options,
                    badge,
                });
                break;
            case 'join-error':
                fail(
                    event.channel
                        ? new RaidSessionInvalidError(event.error, event.channel)
                        : new RaidJoinError(event.error),
                );
                break;
            case 'seat':
                if (state.playerId !== event.playerId) emotes.destroyEmotes();
                state.setPlayerId(event.playerId);
                painting.setSeat(event.playerId);
                break;
            case 'credentials':
                raidSessions.store(options.activeRun, healthUrl, event.credentials);
                break;
            case 'missed-round':
                raidSessions.remove(options.activeRun.id);
                location.reload();
                break;
            case 'diagnostic':
                badge.receive(event);
                break;
            case 'emote':
                foundation.emoteLifecycle?.current?.receive(event.playerId, event.bytes);
                break;
            case 'loot':
                state.setLoot(event.data);
                options.saveFieldLoot?.(event.data);
                break;
            case 'terminal':
                stage.encounter.raid.recordReason(event.facts.reason);
                hud.setResult(event.facts.outcome);
                result.acceptConfirmed(event.facts);
                break;
            case 'scene':
                this.#changeScene(event, { actorView, state, bossView, painting });
                break;
            default:
                this.#applySceneEvent(event, {
                    hud,
                    actorView,
                    painting,
                    bossView,
                    stage,
                    state,
                    foundation,
                });
                break;
        }
    }
}

export class ProjectedWorkerPainting {
    #ports;
    #pacer = new FramePacer({ minHz: 60 });
    #id;
    #prev;
    #boundFrame;
    constructor(host, stage, state, badge, emitFeedback) {
        this.#ports = { host, stage, state, badge, emitFeedback };
        this.#boundFrame = this.#frame.bind(this);
    }
    #frame(now) {
        const { host, stage, state, badge, emitFeedback } = this.#ports;
        const { actorView, bossView, painting, clock } = stage;

        if (state.closed) return;
        host.readFrame((bytes) => {
            const sample = actorView.readFrame(
                bytes,
                (kind, _id, visible, pose) => bossView.applyPose(kind, visible, pose),
                now,
            );
            if (sample) {
                state.acceptFrame(sample.confirmedTick);
                clock.seek(sample.tick);
            }
        });
        const presentationFrame = actorView.interpolate(now);
        state.flushFeedback(clock.simTick, emitFeedback);
        if (this.#pacer.accept(now)) {
            state.noteDraw();
            painting.draw(now, this.#prev == null ? 0 : Math.min(0.05, (now - this.#prev) / 1000));
            badge.draw(now, presentationFrame, clock.simTick, (message) => host.send(message));
            this.#prev = now;
        }
        this.#id = requestAnimationFrame(this.#boundFrame);
    }
    start() {
        this.#id = requestAnimationFrame(this.#boundFrame);
    }
    stop() {
        cancelAnimationFrame(this.#id);
    }
}

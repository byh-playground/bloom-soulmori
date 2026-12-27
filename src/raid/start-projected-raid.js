import { applyLifeFeedback } from './projected-life.js';
import { ProjectedAdmission } from './projected-admission.js';
import { WindowRaidSocketBridge } from './relay/worker-raid-socket.js';
import * as THREE from '../vendor/three/three.module.js';
import { FramePacer } from '../vendor/gamekit/simloop.js';
import { prepareRaidFoundation } from './raid-mount-foundation.js';
import { mountRaidControls } from './raid-controls.js';
import { createRaidWorkerStage } from './raid-worker-stage.js';
import { RAID_FRAME_BYTES } from './raid-worker-frame.js';
import { createRaidOutcome } from './raid-outcome.js';
import { RaidOverlayPreparation } from '../ui/raid-hud.js';
import { RaidRecoveryCard } from '../ui/online-raid-ui.js';
import {
    loadRaidSession,
    removeRaidSession,
    storeRaidSession,
    RaidJoinError,
    RaidSessionInvalidError,
} from './entry.js';
import { ArcherLooks } from '../progression/looks.js';
import { RaidWorkerDebug } from './raid-worker-debug.js';
import { RaidEmoteLifecycle } from './raid-emote-lifecycle.js';
import { createWorkerRaidBadge } from './raid-worker-network-badge.js';

function wireProjectedOutcome({
    options,
    encounter,
    foundation,
    controls,
    hud,
    close,
    readConfirmedLoot,
    beforeVoluntaryLeave,
    emotes,
}) {
    return createRaidOutcome({
        ...options,
        settings: foundation.settings,
        settingsToggle: foundation.settingsToggle,
        readOnline: () => ({ close }),
        readConfirmedLoot,
        beforeVoluntaryLeave,
        readResultFacts: () => ({
            outcome: 'playing',
            phase: hud.readPlayer()?.participant.phase,
            damage: (1 - encounter.boss.hp / encounter.boss.maxHp) * 100,
            souls: hud.readSouls(),
        }),
        readView: () => controls.view,
        resetInputs: controls.resetInputs,
        destroyEmotes: emotes.destroyEmotes.bind(emotes),
        cue: foundation.cue,
        finale: encounter.finale,
        finalize() {
            encounter.finaleClock.started = performance.now();
        },
        updateRaidHud: hud.redraw.bind(hud),
    });
}

function receiveFx(event, visual, foundation) {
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

function installWorkerPainting(host, stage, state, badge, emitFeedback) {
    const { actorView, bossView, painting, clock } = stage;
    const paint = new FramePacer({ minHz: 60 });
    let id;
    let prev;
    function frame(now) {
        if (state.closed) return;
        host.readFrame((bytes) => {
            const sample = actorView.readFrame(
                bytes,
                (kind, _id, visible, pose) => bossView.applyPose(kind, visible, pose),
                now,
            );
            if (sample) {
                state.frameEpoch = state.epoch;
                state.confirmedTick = sample.confirmedTick;
                clock.seek(sample.tick);
            }
        });
        const presentationFrame = actorView.interpolate(now);
        for (let i = 0; i < state.pendingFeedback.length;) {
            const effect = state.pendingFeedback[i];
            if (state.frameEpoch !== state.epoch || effect.tick > clock.simTick) {
                i++;
                continue;
            }
            state.pendingFeedback.splice(i, 1);
            emitFeedback(effect);
        }
        if (paint.accept(now)) {
            state.drawCount = (state.drawCount ?? 0) + 1;
            painting.draw(now, prev == null ? 0 : Math.min(0.05, (now - prev) / 1000));
            badge.draw(now, presentationFrame, clock.simTick, (message) => host.send(message));
            prev = now;
        }
        id = requestAnimationFrame(frame);
    }
    id = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(id);
}

function receiveProjectedFeedback(event, stage, foundation) {
    const { kind, data } = event;
    const { encounter, actorView, painting, visual } = stage;
    switch (kind) {
        case 'stuck-arrow':
            painting.impactArrow(...data);
            break;
        case 'flash': {
            const [source, id, part, duration] = data;
            const bossPart = part === 'chestMain' ? encounter.chestMain : encounter.boss.coreMesh;
            const node = source === 'boss' ? bossPart : actorView.archer(id)?.[part];
            if (node) visual.flashMesh(node, duration);
            break;
        }
        case 'fall':
        case 'rescue':
            applyLifeFeedback(event, stage);
            break;
        default:
            receiveFx(event, visual, foundation);
    }
}

function applySceneEvent(event, { stage, hud, actorView, painting, bossView, state, foundation }) {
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
        if (event.kind === 'fall' || event.kind === 'rescue') state.pendingFeedback.push(event);
        else receiveProjectedFeedback(event, stage, foundation);
    }
}

function applyAdmission(
    event,
    { state, foundation, controls, hud, emotes, connected, options, badge },
) {
    state.generation = event.generation;
    state.ready = event.ready;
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

function changeScene(event, { actorView, state, bossView, painting }) {
    if (actorView.setScene(event)) {
        if (state.roomKey !== event.roomKey) {
            bossView.reset();
            painting.clearRoomEffects();
        }
        state.pendingFeedback.length = 0;
        state.epoch = event.epoch;
        state.roomKey = event.roomKey;
    }
}

function createEventConsumer({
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
}) {
    const { hud, actorView, painting, bossView } = stage;
    const healthUrl = options.onlineConfig.healthUrl;
    return function onEvent(event) {
        if (event.type?.startsWith('record-')) return options.usage?.receive(event);
        switch (event.type) {
            case 'status':
                applyAdmission(event, {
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
                state.playerId = event.playerId;
                painting.setSeat(event.playerId);
                break;
            case 'credentials':
                storeRaidSession(options.activeRun, healthUrl, event.credentials);
                break;
            case 'missed-round':
                removeRaidSession(options.activeRun.id);
                location.reload();
                break;
            case 'diagnostic':
                badge.receive(event);
                break;
            case 'emote':
                foundation.emoteLifecycle?.current?.receive(event.playerId, event.bytes);
                break;
            case 'loot':
                state.confirmedLoot = event.data;
                options.saveFieldLoot?.(event.data);
                break;
            case 'terminal':
                stage.encounter.raid.recordReason(event.facts.reason);
                hud.setResult(event.facts.outcome);
                result.acceptConfirmed(event.facts);
                break;
            case 'scene':
                changeScene(event, { actorView, state, bossView, painting });
                break;
            default:
                applySceneEvent(event, {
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
    };
}

function bindProjectedControls({ options, visual, foundation, hud, send, emotes }) {
    const view = visual.renderer.domElement;
    const controls = mountRaidControls(
        {
            ...visual,
            view,
            settings: foundation.settings,
            settingsToggle: foundation.settingsToggle,
            onlineConfig: options.onlineConfig,
            onlineReady: () => foundation.onlineReady,
            sendWorkerInput: send,
            active: () =>
                foundation.onlineReady &&
                hud.readPlayer()?.participant.phase !== 'eliminated' &&
                hud.isPlaying(),
            canResonate: hud.canResonate.bind(hud),
            onMovementChange: hud.redraw.bind(hud),
            playing: hud.isPlaying.bind(hud),
            destroyEmotes: emotes.destroyEmotes.bind(emotes),
        },
        visual.zoomLevel,
    );
    controls.resizeView();
    return { ...controls, view };
}

function workerInit(options) {
    const { activeRun, launchSeed, launchProfile, dungeonTier } = options;
    const { healthUrl, guest } = options.onlineConfig;
    const previous = options.onlineConfig.partyRun ? null : loadRaidSession(activeRun, healthUrl);
    return {
        launchSeed,
        launchProfile,
        dungeonTier,
        record: Boolean(options.usage),
        connection: {
            healthUrl,
            privateChannel: activeRun.privateChannel,
            useWindowCarrier: typeof options.onlineConfig.openBrowserRaidSocket === 'function',
            tier: dungeonTier,
            meta: {
                loadout: activeRun.loadout,
                look: ArcherLooks.normalize(activeRun.look),
                freshLoot: activeRun.freshLoot === true,
                guest,
            },
            resumeCredentials: previous?.ticket ? previous : null,
            previousChannel: previous?.channel ?? activeRun.previousChannel,
        },
    };
}

function visualDebugAllowed(params) {
    return params.get('debug') === '1' && ['127.0.0.1', 'localhost'].includes(location.hostname);
}

function makeWorkerEmotes({ stage, foundation, state, send }) {
    const lifecycle = new RaidEmoteLifecycle({
        preview: false,
        referenceArt: false,
        online: true,
        players: stage.actorView.players,
        readRaidStatus: () => (stage.hud.isPlaying() ? 'playing' : 'finished'),
        readLocalId: () => state.playerId,
        send: (bytes) => send({ type: 'emote', generation: state.generation, bytes }),
    });
    foundation.emoteLifecycle = lifecycle;
    return lifecycle;
}

async function wireHost({
    stage,
    state,
    options,
    foundation,
    controls,
    result,
    emotes,
    badge,
    close,
    workerUrls,
    createSimulationHost,
}) {
    const admission = await ProjectedAdmission.prepare(options.onlineConfig);
    const diagnostic = visualDebugAllowed(stage.visual.paramsArt);
    let onDebug, bridge;
    const onEvent = createEventConsumer({
        options,
        stage,
        foundation,
        controls,
        result,
        state,
        connected: admission.connected,
        fail: admission.fail.bind(admission),
        emotes,
        badge,
    });
    const host = await createSimulationHost({
        ...workerUrls,
        frameBytes: RAID_FRAME_BYTES,
        init: { ...workerInit(options), diagnostic },
        onError(error) {
            if (!state.ready) return admission.fail(error);
            close();
            foundation.loading.hidden = false;
            new RaidRecoveryCard(
                foundation.loading,
                '레이드 연결이 중단됐어요. 다시 입장해 주세요.',
                true,
                () => options.routeTo('/', true),
                options.abandonDisconnectedRaid,
            ).showRaidRecovery();
        },
        onEvent(event) {
            if (bridge?.receive(event)) return;
            if (admission.hold(event)) return;
            onEvent(event);
            onDebug?.(event);
        },
    });
    if (admission.openSocket)
        bridge = new WindowRaidSocketBridge(admission.openSocket, (packet) => host.send(packet));
    onDebug = RaidWorkerDebug.attach({ host, stage, state, enabled: diagnostic });
    return { host, bridge, admitted: admission.finish(onEvent) };
}

// The same launcher works with shared, transferable and inline SimulationHost.
// No main-thread combat graph is mounted on this route.
export async function startProjectedRaid(options, createSimulationHost, workerUrls) {
    const foundation = prepareRaidFoundation(options);
    let controls, host, bridge, stopPaint, badge;
    const stage = await createRaidWorkerStage(options, foundation, () => controls);
    const state = {
        closed: false,
        epoch: -1,
        pendingFeedback: [],
        confirmedLoot: { receipts: [], firstRoom: false },
    };
    const send = (message) => host?.send(message) ?? false;
    const emotes = makeWorkerEmotes({ stage, foundation, state, send });
    function visibility() {
        send({ type: 'visibility', hidden: document.hidden });
    }
    function close() {
        if (state.closed) return;
        state.closed = true;
        options.usage?.interrupt();
        document.removeEventListener('visibilitychange', visibility);
        controls.setWorkerAdmission({ generation: state.generation ?? 0, ready: false });
        stopPaint?.();
        emotes.destroyEmotes();
        badge?.close();
        bridge?.close();
        void host?.close();
    }
    controls = bindProjectedControls({ ...stage, options, foundation, send, emotes });
    badge = createWorkerRaidBadge(controls.view);
    const result = wireProjectedOutcome({
        ...stage,
        options,
        foundation,
        controls,
        close,
        emotes,
        readConfirmedLoot: () => state.confirmedLoot,
        beforeVoluntaryLeave: () => bridge?.beforeVoluntaryLeave(),
    });
    await stage.painting.warm();
    await new RaidOverlayPreparation(foundation.loading).prepareRaidOverlay();
    const opened = await wireHost({
        stage,
        state,
        options,
        foundation,
        controls,
        result,
        emotes,
        badge,
        close,
        workerUrls,
        createSimulationHost,
    });
    host = opened.host;
    bridge = opened.bridge;
    document.addEventListener('visibilitychange', visibility);
    stopPaint = installWorkerPainting(host, stage, state, badge, (event) =>
        receiveProjectedFeedback(event, stage, foundation),
    );
    visibility();
    send({ type: 'open' });
    try {
        await opened.admitted;
    } catch (error) {
        close();
        throw error;
    }
    controls.view.focus({ preventScroll: true });
}

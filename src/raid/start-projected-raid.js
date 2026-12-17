import * as THREE from '../vendor/three/three.module.js';
import { FramePacer } from '../vendor/gamekit/simloop.js';
import { prepareRaidFoundation } from './raid-mount-foundation.js';
import { mountRaidControls } from './raid-controls.js';
import { createRaidWorkerStage } from './raid-worker-stage.js';
import { RAID_FRAME_BYTES } from './raid-worker-frame.js';
import { createRaidOutcome } from './raid-outcome.js';
import { prepareRaidOverlay } from '../ui/raid-hud.js';
import { showRaidRecovery } from '../ui/online-raid-ui.js';
import { loadRaidSession, removeRaidSession, storeRaidSession, RaidJoinError } from './entry.js';
import { normalizeLook } from '../progression/looks.js';
import { time } from './simulation/rules.js';

function wireProjectedOutcome({
    options,
    encounter,
    foundation,
    controls,
    hud,
    close,
    readConfirmedLoot,
}) {
    return createRaidOutcome({
        ...options,
        settings: foundation.settings,
        settingsToggle: foundation.settingsToggle,
        readOnline: () => ({ close }),
        readConfirmedLoot,
        readResultFacts: () => ({
            outcome: 'playing',
            phase: hud.readPlayer()?.participant.phase,
            damage: (1 - encounter.boss.hp / encounter.boss.maxHp) * 100,
            souls: 0,
        }),
        readView: () => controls.view,
        resetInputs: controls.resetInputs,
        destroyEmotes() {},
        cue: foundation.cue,
        finale: encounter.finale,
        finalize() {
            encounter.finaleClock.started = performance.now();
        },
        updateRaidHud: hud.redraw,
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

function installWorkerPainting(host, stage, state) {
    const { actorView, bossView, painting, clock } = stage;
    const paint = new FramePacer({ minHz: 60 });
    let id;
    let prev;
    function frame(now) {
        if (state.closed) return;
        host.readFrame((bytes) => {
            const sample = actorView.readFrame(bytes, (kind, _id, visible, pose) =>
                bossView.applyPose(kind, visible, pose),
            );
            if (sample) {
                clock.simTick = sample.tick;
                clock.simTimeMs = time.tickToMs(sample.tick);
            }
        });
        if (paint.accept(now)) {
            painting.draw(now, prev == null ? 0 : Math.min(0.05, (now - prev) / 1000));
            prev = now;
        }
        id = requestAnimationFrame(frame);
    }
    id = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(id);
}

function applySceneEvent(event, { hud, actorView, painting, bossView, visual, state, foundation }) {
    if (state.epoch !== event.epoch) return;
    if (event.type === 'hud') hud.update(event);
    else if (event.type === 'drops') {
        hud.setDrops(event.drops);
        painting.setDrops(event);
    } else if (event.type === 'trap') actorView.drawTrap(event.frame);
    else if (event.type === 'boss-view') bossView.receive(event);
    else if (event.type === 'fx') receiveFx(event, visual, foundation);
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
}) {
    const { hud, actorView, painting, bossView, visual } = stage;
    const healthUrl = options.onlineConfig.healthUrl;
    const leave = () => options.routeTo('/', true);
    return function onEvent(event) {
        switch (event.type) {
            case 'status':
                state.generation = event.generation;
                foundation.onlineReady = event.ready;
                controls.setWorkerAdmission({ generation: event.generation, ready: event.ready });
                hud.setReady(event.ready);
                document.getElementById('raid-mode').textContent = event.status;
                foundation.loading.hidden = event.ready;
                if (event.ready) connected();
                else showRaidRecovery(foundation.loading, event.status, event.failed, leave);
                break;
            case 'join-error':
                fail(new RaidJoinError(event.error));
                break;
            case 'credentials':
                storeRaidSession(options.activeRun, healthUrl, event.credentials);
                break;
            case 'missed-round':
                removeRaidSession(options.activeRun.id);
                location.reload();
                break;
            case 'loot':
                state.confirmedLoot = event.data;
                options.saveFieldLoot?.(event.data);
                break;
            case 'terminal':
                hud.setResult(event.facts.outcome);
                result.acceptConfirmed(event.facts);
                break;
            case 'scene':
                if (actorView.setScene(event)) {
                    if (state.roomKey !== event.roomKey) bossView.reset();
                    state.epoch = event.epoch;
                    state.roomKey = event.roomKey;
                }
                break;
            default:
                applySceneEvent(event, {
                    hud,
                    actorView,
                    painting,
                    bossView,
                    visual,
                    state,
                    foundation,
                });
                break;
        }
    };
}

function bindProjectedControls({ options, visual, foundation, hud, send }) {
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
            canResonate: hud.canResonate,
            onMovementChange: hud.redraw,
            playing: hud.isPlaying,
            destroyEmotes() {},
        },
        visual.zoomLevel,
    );
    controls.resizeView();
    return { ...controls, view };
}

function workerInit(options) {
    const { activeRun, launchSeed, launchProfile, dungeonTier } = options;
    const { healthUrl, guest } = options.onlineConfig;
    const previous = loadRaidSession(activeRun, healthUrl);
    return {
        launchSeed,
        launchProfile,
        dungeonTier,
        connection: {
            healthUrl,
            tier: dungeonTier,
            meta: {
                loadout: activeRun.loadout,
                look: normalizeLook(activeRun.look),
                freshLoot: activeRun.freshLoot === true,
                guest,
            },
            resumeCredentials: previous?.ticket ? previous : null,
            previousChannel: previous?.channel ?? activeRun.previousChannel,
        },
    };
}

// The same launcher works with shared, transferable and inline SimulationHost.
// No main-thread combat graph is mounted on this route.
export async function startProjectedRaid(options, createSimulationHost, workerUrls) {
    const foundation = prepareRaidFoundation(options);
    let controls, host, stopPaint;
    const stage = await createRaidWorkerStage(options, foundation, () => controls);
    const state = { closed: false, epoch: -1, confirmedLoot: { receipts: [], firstRoom: false } };
    const send = (message) => host?.send(message) ?? false;
    function visibility() {
        send({ type: 'visibility', hidden: document.hidden });
    }
    function close() {
        if (state.closed) return;
        state.closed = true;
        document.removeEventListener('visibilitychange', visibility);
        controls.setWorkerAdmission({ generation: state.generation ?? 0, ready: false });
        stopPaint?.();
        void host?.close();
    }
    controls = bindProjectedControls({ ...stage, options, foundation, send });
    const result = wireProjectedOutcome({
        ...stage,
        options,
        foundation,
        controls,
        close,
        readConfirmedLoot: () => state.confirmedLoot,
    });
    await stage.painting.warm();
    await prepareRaidOverlay(foundation.loading);
    const admitted = Promise.withResolvers();
    host = await createSimulationHost({
        ...workerUrls,
        frameBytes: RAID_FRAME_BYTES,
        init: workerInit(options),
        onError: admitted.reject,
        onEvent: createEventConsumer({
            options,
            stage,
            foundation,
            controls,
            result,
            state,
            connected: admitted.resolve,
            fail: admitted.reject,
        }),
    });
    document.addEventListener('visibilitychange', visibility);
    stopPaint = installWorkerPainting(host, stage, state);
    visibility();
    send({ type: 'open' });
    try {
        await admitted.promise;
    } catch (error) {
        close();
        throw error;
    }
    controls.view.focus({ preventScroll: true });
}

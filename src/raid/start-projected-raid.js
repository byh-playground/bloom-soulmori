import { ProjectedAdmission } from './projected-admission.js';
import { WindowRaidSocketBridge } from './relay/worker-raid-socket.js';
import { RaidFoundation } from './raid-mount-foundation.js';
import { RaidBrowserControls } from './raid-controls.js';
import { RaidWorkerStage } from './raid-worker-stage.js';
import { RAID_FRAME_BYTES } from './raid-worker-frame.js';
import { createRaidOutcome } from './raid-outcome.js';
import { RaidOverlayPreparation } from '../ui/raid-hud.js';
import { RaidRecoveryCard } from '../ui/online-raid-ui.js';
import { raidSessions } from './entry.js';
import { ArcherLooks } from '../progression/looks.js';
import { RaidWorkerDebug } from './raid-worker-debug.js';
import { RaidEmoteLifecycle } from './raid-emote-lifecycle.js';
import { createWorkerRaidBadge } from './raid-worker-network-badge.js';
import {
    ProjectedRaidState,
    ProjectedFeedback,
    ProjectedEventConsumer,
    ProjectedWorkerPainting,
} from './projected-raid-events.js';

class ProjectedRaidPorts {
    static wireProjectedOutcome({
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

    static bindProjectedControls({ options, visual, foundation, hud, send, emotes }) {
        const view = visual.renderer.domElement;
        const controls = new RaidBrowserControls(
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
        controls.view = view;
        return controls;
    }

    static workerInit(options) {
        const { activeRun, launchSeed, launchProfile, dungeonTier } = options;
        const { healthUrl, guest } = options.onlineConfig;
        const previous = options.onlineConfig.partyRun
            ? null
            : raidSessions.load(activeRun, healthUrl);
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

    static visualDebugAllowed(params) {
        return (
            params.get('debug') === '1' && ['127.0.0.1', 'localhost'].includes(location.hostname)
        );
    }

    static makeWorkerEmotes({ stage, foundation, state, send }) {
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
}
class ProjectedWorkerLink {
    #bridge;
    #host;
    #onDebug;
    get bridge() {
        return this.#bridge;
    }
    get host() {
        return this.#host;
    }
    async open({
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
        feedback,
    }) {
        const admission = await ProjectedAdmission.prepare(options.onlineConfig);
        const diagnostic = ProjectedRaidPorts.visualDebugAllowed(stage.visual.paramsArt);
        const consumer = new ProjectedEventConsumer(
            {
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
            },
            feedback,
        );
        const onEvent = consumer.receive.bind(consumer);
        const owner = this;
        const host = await createSimulationHost({
            ...workerUrls,
            frameBytes: RAID_FRAME_BYTES,
            init: { ...ProjectedRaidPorts.workerInit(options), diagnostic },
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
                if (owner.#bridge?.receive(event)) return;
                if (admission.hold(event)) return;
                onEvent(event);
                owner.#onDebug?.(event);
            },
        });
        this.#host = host;
        if (admission.openSocket)
            this.#bridge = new WindowRaidSocketBridge(admission.openSocket, (packet) =>
                host.send(packet),
            );
        this.#onDebug = RaidWorkerDebug.attach({ host, stage, state, enabled: diagnostic });
        return { admitted: admission.finish(onEvent) };
    }
}

// The same launcher works with shared, transferable and inline SimulationHost.
// No main-thread combat graph is mounted on this route.
export class ProjectedRaidSession {
    #options;
    #createSimulationHost;
    #workerUrls;
    #state = new ProjectedRaidState();
    #link = new ProjectedWorkerLink();
    #foundation;
    #stage;
    #controls;
    #badge;
    #emotes;
    #painting;
    #boundVisibility;
    constructor(options, createSimulationHost, workerUrls) {
        this.#options = options;
        this.#createSimulationHost = createSimulationHost;
        this.#workerUrls = workerUrls;
        this.#boundVisibility = this.#visibility.bind(this);
    }
    #send(message) {
        return this.#link.host?.send(message) ?? false;
    }
    #visibility() {
        this.#send({ type: 'visibility', hidden: document.hidden });
    }
    close() {
        if (!this.#state.close()) return;
        this.#options.usage?.interrupt();
        document.removeEventListener('visibilitychange', this.#boundVisibility);
        this.#controls.setWorkerAdmission({
            generation: this.#state.generation ?? 0,
            ready: false,
        });
        this.#painting?.stop();
        this.#emotes.destroyEmotes();
        this.#badge?.close();
        this.#link.bridge?.close();
        void this.#link.host?.close();
    }
    async start() {
        const options = this.#options,
            state = this.#state;
        const foundation = (this.#foundation = new RaidFoundation(options));
        const stage = (this.#stage = await RaidWorkerStage.create(
            options,
            foundation,
            () => this.#controls,
        ));
        const send = this.#send.bind(this),
            close = this.close.bind(this);
        const emotes = (this.#emotes = ProjectedRaidPorts.makeWorkerEmotes({
            stage,
            foundation,
            state,
            send,
        }));
        const controls = (this.#controls = ProjectedRaidPorts.bindProjectedControls({
            ...stage,
            options,
            foundation,
            send,
            emotes,
        }));
        const badge = (this.#badge = createWorkerRaidBadge(controls.view));
        const result = ProjectedRaidPorts.wireProjectedOutcome({
            ...stage,
            options,
            foundation,
            controls,
            close,
            emotes,
            readConfirmedLoot: () => state.confirmedLoot,
            beforeVoluntaryLeave: () => this.#link.bridge?.beforeVoluntaryLeave(),
        });
        await stage.painting.warm();
        await new RaidOverlayPreparation(foundation.loading).prepareRaidOverlay();
        const feedback = new ProjectedFeedback(stage, foundation);
        // Keep host opening separate from waiting for party admission; the open message follows listener and frame installation.
        const opened = await this.#link.open({
            stage,
            state,
            options,
            foundation,
            controls,
            result,
            emotes,
            badge,
            close,
            workerUrls: this.#workerUrls,
            createSimulationHost: this.#createSimulationHost,
            feedback,
        });
        document.addEventListener('visibilitychange', this.#boundVisibility);
        this.#painting = new ProjectedWorkerPainting(
            this.#link.host,
            stage,
            state,
            badge,
            feedback.receive.bind(feedback),
        );
        this.#painting.start();
        this.#visibility();
        send({ type: 'open' });
        try {
            await opened.admitted;
        } catch (error) {
            close();
            throw error;
        }
        controls.view.focus({ preventScroll: true });
    }
}
export function startProjectedRaid(...args) {
    return new ProjectedRaidSession(...args).start();
}

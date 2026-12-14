import { createRaidWorldPresentation } from './raid-world-presentation.js';
import { SHOT } from './archer-specialties.js';
import { createDashRollPresentation, createDashRollTrail } from './dash-roll.js';
import { createPixelMotion } from './actor-pixel-layer.js';
import { RUNTIME, DT } from './rules.js';
import { RAID_RENDER_MIN_HZ } from './render-presentation.js';
import { PresentationRuntime } from '../vendor/gamekit/multiplayer.js';
import * as THREE from 'three';
import { createLoop, FramePacer } from '../vendor/gamekit/simloop.js';
import { isResonance, resonanceBowPose } from './resonance.js';
import { RenderStats } from '../vendor/gamekit/three-kit.js';
import { GAMEKIT_VERSION } from '../version.js';

// Owns frame publication, actor presentation state and the local display loop.
function recordResonancePose(mountState, shot) {
    const pose = resonanceBowPose(shot.age, shot.shot === SHOT.resonanceEncore);
    if (!pose) return;
    const previous = mountState.presentation.resonanceDraws.get(shot.shooter);
    // During rabbit's second shot use the newest release, not the earlier recoil.
    if (!previous || (shot.age >= 0 && shot.age < previous.age))
        mountState.presentation.resonanceDraws.set(shot.shooter, { shot, pose, age: shot.age });
}

function renderFlyingArrows(mountState, camera, presentedFlight) {
    mountState.presentation.resonanceDraws.clear();
    const reduced = mountState.visual.reducedMotion.matches;
    mountState.visual.resonanceVfx.begin();
    mountState.weapons.arrowPresentation.render(
        mountState.encounter.finaleClock.started == null ? mountState.visual.arrows : [],
        camera,
        mountState.weapons.arrowProgress,
        presentedFlight,
        (shot) => {
            if (isResonance(shot.shot)) mountState.presentation.recordResonancePose(shot);
            mountState.visual.resonanceVfx.add(
                shot,
                reduced,
                shot.shooter === mountState.population.player ||
                    shot.shooter.ownerId === mountState.population.player.id,
            );
        },
    );
    mountState.visual.resonanceVfx.submit();
}

function renderRaid(
    mountState,
    {
        frameTimeMs,
        presentedFlight,
        alpha = 1,
        motionTick = Math.max(0, mountState.population.clock.simTick - 1 + alpha),
    },
) {
    mountState.presentation.actorFrame.localRoot = mountState.population.player.root;
    mountState.presentation.actorFrame.time = frameTimeMs;
    let view = mountState.visual.camera;
    if (mountState.presentation.presentedCamera && mountState.visual.artControls.enabled) {
        view = mountState.presentation.presentedCamera.copy(mountState.visual.camera, false);
        view.position.copy(
            mountState.presentation.easeCamera(mountState.visual.camera.position, frameTimeMs),
        );
    }
    mountState.presentation.renderFlyingArrows(view, presentedFlight);
    mountState.presentation.stats.begin();
    mountState.presentation.raidWorldPresentation.draw(view, frameTimeMs, motionTick);
    mountState.presentation.stats.end();
    if (mountState.options.preview && !mountState.presentation.demoAnnounced) {
        mountState.presentation.demoAnnounced = true;
        if (parent !== window) parent.postMessage({ type: 'soulmori-demo-ready' }, '*');
    }
    if (mountState.presentation.debug && frameTimeMs - mountState.presentation.lastStatsAt >= 500) {
        mountState.presentation.lastStatsAt = frameTimeMs;
        const boss = mountState.visual.bossPresentation.getStats();
        mountState.presentation.debugStats.textContent = `${GAMEKIT_VERSION} · ${RUNTIME.tickRate} TPS (설정)\n${mountState.presentation.stats.line()}\n보스 ${boss.instances} 인스턴스 · ${boss.batches} 묶음 · ${boss.uploads} 버퍼 갱신\n영혼 ${mountState.population.units.length - 1} · 화살 ${mountState.visual.arrows.length}\n식생·환경 인스턴스 ${mountState.visual.artLandscape.counts.instances.toLocaleString()} · HDR ${mountState.visual.artPost.hdr ? 'ON' : 'OFF'} · ${mountState.visual.artControls.enabled ? mountState.visual.artPost.aaLabel : 'Canvas AA'}`;
    }
}

function renderActorFrame(mountState, frameTimeMs, viewFrame) {
    const registry = mountState.visual.actors.registry;
    mountState.presentation.renderRaid({
        frameTimeMs,
        motionTick:
            registry.modelFor(viewFrame, mountState.encounter.boss.root)?.flight ??
            mountState.population.clock.simTick,
        presentedFlight: (arrow) => registry.modelFor(viewFrame, arrow)?.flight,
    });
}

export function bindPresentationPorts(mountState) {
    mountState.presentation.recordResonancePose = recordResonancePose.bind(null, mountState);
    mountState.presentation.renderFlyingArrows = renderFlyingArrows.bind(null, mountState);
    mountState.presentation.renderRaid = renderRaid.bind(null, mountState);
    mountState.presentation.renderActorFrame = renderActorFrame.bind(null, mountState);
}

export function prepareFrameResources(mountState) {
    mountState.presentation.stats = new RenderStats(mountState.visual.renderer);
    mountState.presentation.debugStats = document.getElementById('debug-stats');
    mountState.presentation.debug = mountState.visual.paramsArt.get('debug') === '1';
    mountState.presentation.manualTest =
        mountState.presentation.debug &&
        mountState.visual.paramsArt.get('manual') === '1' &&
        ['localhost', '127.0.0.1'].includes(location.hostname);
    mountState.presentation.debugStats.hidden = !mountState.presentation.debug;
    mountState.presentation.lastStatsAt = -1000;
    mountState.presentation.demoAnnounced = false;
    mountState.presentation.paintLocal = new FramePacer({ minHz: RAID_RENDER_MIN_HZ });
    mountState.presentation.resonanceDraws = new Map();
    // Dungeon enemies share the archers’ depth-aware atlas, not a second overlay.
    mountState.presentation.actorFrame = {
        units: mountState.visual.actors.units,
        archer: mountState.visual.archerPresentation,
        localRoot: null,
        time: 0,
        tickMs: DT * 1000,
    };
    mountState.presentation.presentedCamera = mountState.visual.actorPixels
        ? mountState.visual.camera.clone()
        : null;
    mountState.presentation.easeCamera = mountState.visual.actorPixels
        ? createPixelMotion(THREE, mountState.presentation.actorFrame.tickMs, 3)
        : null;
    mountState.presentation.dashRoll = createDashRollPresentation();
    mountState.presentation.dashTrail = mountState.visual.reducedMotion.matches
        ? null
        : createDashRollTrail(THREE, mountState.visual.scene, mountState.visual.boxGeo);
    mountState.presentation.correctedFlash = 0;
    mountState.presentation.volleyNumberClock = () =>
        mountState.presentation.manualTest
            ? mountState.population.clock.simTimeMs
            : performance.now();
}

export function bindWorldPresenter(mountState) {
    mountState.presentation.raidWorldPresentation = createRaidWorldPresentation({
        THREE,
        actors: mountState.visual.actors,
        actorFrame: mountState.presentation.actorFrame,
        boss: mountState.encounter.boss,
        motion: mountState.encounter.motion,
        onlineConfig: mountState.options.onlineConfig,
        chestMain: mountState.encounter.chestMain,
        flashing: mountState.visual.flashing,
        twin: mountState.encounter.twin,
        creature: mountState.encounter.creature,
        giant: mountState.encounter.giant,
        debug: mountState.presentation.debug,
        resonanceDraws: mountState.presentation.resonanceDraws,
        isSoulEmerging: mountState.population.isSoulEmerging,
        archerPresentation: mountState.visual.archerPresentation,
        artLandscape: mountState.visual.artLandscape,
        artPost: mountState.visual.artPost,
        scene: mountState.visual.scene,
        spectatorTarget: mountState.controls.spectatorTarget,
        pointToPlayer: mountState.markers.pointToPlayer,
        drawLootIcons: mountState.dungeon.drawLootIcons,
        fieldLoot: mountState.dungeon.fieldLoot,
        raid: mountState.encounter.raid,
        preview: mountState.options.preview,
        referenceArt: mountState.visual.referenceArt,
        soulOwners: mountState.markers.soulOwners,
        soulWisps: mountState.population.soulWisps,
        drawSoulTimers: mountState.markers.drawSoulTimers,
        units: mountState.population.units,
        drawMainSouls: mountState.markers.drawMainSouls,
        players: mountState.population.players,
        deathFx: mountState.encounter.deathFx,
        drawLootMarkers: mountState.dungeon.drawLootMarkers,
        reducedMotion: mountState.visual.reducedMotion,
        volleyNumbers: mountState.visual.volleyNumbers,
        actionProgress: mountState.combat.actionProgress,
        drawEncounter: mountState.dungeon.drawEncounter,
        drawVolley: mountState.attacks.drawVolley,
        warning: mountState.encounter.warning,
        charge: mountState.foundation.charge,
        telegraph: mountState.encounter.telegraph,
        scatterEvery: mountState.foundation.COMBAT.scatterEvery,
        playerRing: mountState.markers.playerRing,
        renderBackups: mountState.encounter.renderBackups,
        dashRoll: mountState.presentation.dashRoll,
        dashTrail: mountState.presentation.dashTrail,
        finale: mountState.encounter.finale,
        volleyNumberClock: mountState.presentation.volleyNumberClock,
        get player() {
            return mountState.population.player;
        },
        get simTick() {
            return mountState.population.clock.simTick;
        },
        get finaleStarted() {
            return mountState.encounter.finaleClock.started;
        },
        get hurtFlash() {
            return mountState.visual.screenEffects.hurtFlash;
        },
        get correctedFlash() {
            return mountState.presentation.correctedFlash;
        },
        get artPostEnabled() {
            return mountState.visual.artControls.enabled;
        },
        get emotes() {
            return mountState.foundation.emotes;
        },
    });
    if (mountState.presentation.debug)
        window.__soulmoriMotion = () => mountState.presentation.raidWorldPresentation.lastMotion;
}

export function createLocalRaidLoop(mountState) {
    mountState.presentation.stepMs = mountState.presentation.actorFrame.tickMs;
    mountState.presentation.localView =
        !mountState.options.onlineConfig && mountState.dungeon.dungeon
            ? new PresentationRuntime({
                  stepMs: mountState.presentation.stepMs,
                  delayMs: mountState.presentation.stepMs,
                  clock: 'bounded',
              })
            : null;
    mountState.presentation.localRoom = null;
    mountState.presentation.localRevision = 0;
    mountState.presentation.loop = createLoop({
        session: mountState.combat.localSession,
        rates: { baseHz: RUNTIME.tickRate, inputHz: RUNTIME.tickRate },
        getInput: mountState.controls.sampleInput,
        onInputRelease: mountState.controls.resetInputs,
        onError(error) {
            mountState.foundation.loading.hidden = false;
            mountState.foundation.loading.textContent = '게임 실행 오류: ' + error.message;
        },
        onAdvance({ tick }, submission, tickTimeMs) {
            if (
                !mountState.presentation.localView ||
                !mountState.dungeon.dungeon.active ||
                mountState.encounter.finaleClock.started !== null
            )
                return;
            const reset = mountState.presentation.localRoom !== mountState.dungeon.dungeon.roomKey;
            if (reset) {
                mountState.presentation.localRoom = mountState.dungeon.dungeon.roomKey;
                mountState.presentation.localRevision++;
                mountState.visual.actors.registry.reset();
            }
            mountState.presentation.localView.capture(
                {
                    revision: mountState.presentation.localRevision,
                    sequence: tick,
                    timeMs: tick * mountState.presentation.stepMs,
                    mode: reset ? 'reset' : 'continuous',
                    entities: mountState.visual.actors.capture(),
                },
                tickTimeMs,
            );
        },
        render: (frame) => {
            if (!mountState.presentation.paintLocal.accept(frame.frameTimeMs)) return;
            if (
                !mountState.presentation.localView ||
                mountState.presentation.localRoom === null ||
                !mountState.dungeon.dungeon.active ||
                mountState.encounter.finaleClock.started !== null
            )
                return mountState.presentation.renderRaid(frame);
            const viewFrame = mountState.presentation.localView.frame(frame.frameTimeMs);
            mountState.visual.actors.registry.present(viewFrame, () =>
                mountState.presentation.renderActorFrame(frame.frameTimeMs, viewFrame),
            );
        },
    });
}

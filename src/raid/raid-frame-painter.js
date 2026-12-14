import { SHOT } from './simulation/archer-specialties.js';
import { RUNTIME } from './simulation/rules.js';
import { GAMEKIT_VERSION } from '../version.js';
import { isResonance, resonanceBowPose } from './simulation/resonance.js';

export function createRaidArrowPainter({
    resonanceDraws,
    reducedMotion,
    resonanceVfx,
    arrowPresentation,
    finaleClock,
    arrows,
    arrowProgress,
    readPlayer,
}) {
    function recordResonancePose(shot) {
        const pose = resonanceBowPose(shot.age, shot.shot === SHOT.resonanceEncore);
        if (!pose) return;
        const previous = resonanceDraws.get(shot.shooter);
        // During rabbit's second shot use the newest release, not the earlier recoil.
        if (!previous || (shot.age >= 0 && shot.age < previous.age))
            resonanceDraws.set(shot.shooter, { shot, pose, age: shot.age });
    }

    function renderFlyingArrows(camera, presentedFlight) {
        resonanceDraws.clear();
        const reduced = reducedMotion.matches;
        resonanceVfx.begin();
        arrowPresentation.render(
            finaleClock.started == null ? arrows : [],
            camera,
            arrowProgress,
            presentedFlight,
            (shot) => {
                if (isResonance(shot.shot)) recordResonancePose(shot);
                const player = readPlayer();
                resonanceVfx.add(
                    shot,
                    reduced,
                    shot.shooter === player || shot.shooter.ownerId === player.id,
                );
            },
        );
        resonanceVfx.submit();
    }

    return renderFlyingArrows;
}

export function createRaidFramePainter({
    clock,
    actorFrame,
    readPlayer,
    camera,
    presentedCamera,
    isArtEnabled,
    easeCamera,
    renderFlyingArrows,
    stats,
    world,
    preview,
    debug,
    debugStats,
    bossPresentation,
    units,
    arrows,
    artLandscape,
    artPost,
    registry,
    bossRoot,
}) {
    let demoAnnounced = false;
    let lastStatsAt = -1000;
    function renderRaid({
        frameTimeMs,
        presentedFlight,
        alpha = 1,
        motionTick = Math.max(0, clock.simTick - 1 + alpha),
    }) {
        actorFrame.localRoot = readPlayer().root;
        actorFrame.time = frameTimeMs;
        let view = camera;
        if (presentedCamera && isArtEnabled()) {
            view = presentedCamera.copy(camera, false);
            view.position.copy(easeCamera(camera.position, frameTimeMs));
        }
        renderFlyingArrows(view, presentedFlight);
        stats.begin();
        world.draw(view, frameTimeMs, motionTick);
        stats.end();
        if (preview && !demoAnnounced) {
            demoAnnounced = true;
            if (parent !== window) parent.postMessage({ type: 'soulmori-demo-ready' }, '*');
        }
        if (debug && frameTimeMs - lastStatsAt >= 500) {
            lastStatsAt = frameTimeMs;
            const boss = bossPresentation.getStats();
            debugStats.textContent = `${GAMEKIT_VERSION} · ${RUNTIME.tickRate} TPS (설정)\n${stats.line()}\n보스 ${boss.instances} 인스턴스 · ${boss.batches} 묶음 · ${boss.uploads} 버퍼 갱신\n영혼 ${units.length - 1} · 화살 ${arrows.length}\n식생·환경 인스턴스 ${artLandscape.counts.instances.toLocaleString()} · HDR ${artPost.hdr ? 'ON' : 'OFF'} · ${isArtEnabled() ? artPost.aaLabel : 'Canvas AA'}`;
        }
    }

    function renderActorFrame(frameTimeMs, viewFrame) {
        renderRaid({
            frameTimeMs,
            motionTick: registry.modelFor(viewFrame, bossRoot)?.flight ?? clock.simTick,
            presentedFlight: (arrow) => registry.modelFor(viewFrame, arrow)?.flight,
        });
    }

    return { renderRaid, renderActorFrame };
}

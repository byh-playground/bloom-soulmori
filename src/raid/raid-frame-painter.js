import { SHOT } from './simulation/archer-specialties.js';
import { RUNTIME } from './simulation/rules.js';
import { GAMEKIT_VERSION } from '../version.js';
import { ResonanceRules } from './simulation/resonance.js';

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
        const pose = ResonanceRules.resonanceBowPose(shot.age, shot.shot === SHOT.resonanceEncore);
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
                if (ResonanceRules.isResonance(shot.shot)) recordResonancePose(shot);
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

// The shrine narrates rendered combat. No timer runs in the host, so a
// stalled preview or a paused tab cannot advance its captions.
function sceneCue(boss, player, arrows, units, last) {
    if (boss.state === 'DOWN' && last !== 'down') return 'down';
    if (last === 'intro' && arrows.length) return 'bow';
    if (boss.action?.phase === 'WINDUP') {
        const cue = boss.action.volley?.length ? 'volley' : 'danger';
        if (last !== cue) return cue;
    }
    if (last !== 'dash' && player.dashRemaining > 0) return 'dash';
    if (last !== 'team' && units.some((unit) => unit.isUserSoul && unit.hp > 0)) return 'team';
    if (last !== 'bow' && arrows.length) return 'bow';
    return null;
}

function previewCues() {
    let lastTick = 0;
    let last = '';
    function show(tick, cue) {
        lastTick = tick;
        last = cue;
        parent.postMessage({ type: 'soulmori-demo-cue', cue }, location.origin);
    }
    return (tick, boss, player, arrows, units) => {
        const elapsed = (tick - lastTick) / RUNTIME.tickRate;
        if (!last || elapsed < 0) return show(tick, 'intro');
        if (elapsed < 2.6) return;
        if (boss.state === 'DEAD') return;
        const next = sceneCue(boss, player, arrows, units, last);
        if (next) show(tick, next);
        else if (elapsed >= 4) show(tick, last === 'goal' ? 'intro' : 'goal');
    };
}

export function createRaidFramePainter({
    boss,
    guidedPreview,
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
    const narrate = guidedPreview ? previewCues() : null;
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
            view.position.copy(easeCamera.sample(camera.position, frameTimeMs));
        }
        renderFlyingArrows(view, presentedFlight);
        stats.begin();
        world.draw(view, frameTimeMs, motionTick);
        stats.end();
        if (preview && !demoAnnounced) {
            demoAnnounced = true;
            document.documentElement.dataset.showcaseReady = '1';
            if (parent !== window) parent.postMessage({ type: 'soulmori-demo-ready' }, '*');
        }
        narrate?.(clock.simTick, boss, readPlayer(), arrows, units);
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

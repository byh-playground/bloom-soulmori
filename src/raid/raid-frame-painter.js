import { SHOT } from './simulation/archer-specialties.js';
import { RUNTIME } from './simulation/rules.js';
import { GAMEKIT_VERSION } from '../version.js';
import { ResonanceRules } from './simulation/resonance.js';

export class RaidArrowPainter {
    #ports;
    constructor({
        resonanceDraws,
        reducedMotion,
        resonanceVfx,
        arrowPresentation,
        finaleClock,
        arrows,
        arrowProgress,
        readPlayer,
    }) {
        this.#ports = {
            resonanceDraws,
            reducedMotion,
            resonanceVfx,
            arrowPresentation,
            finaleClock,
            arrows,
            arrowProgress,
            readPlayer,
        };
    }
    #recordResonancePose(shot) {
        const { resonanceDraws } = this.#ports;
        const pose = ResonanceRules.resonanceBowPose(shot.age, shot.shot === SHOT.resonanceEncore);
        if (!pose) return;
        const previous = resonanceDraws.get(shot.shooter);
        // During rabbit's second shot use the newest release, not the earlier recoil.
        if (!previous || (shot.age >= 0 && shot.age < previous.age))
            resonanceDraws.set(shot.shooter, { shot, pose, age: shot.age });
    }

    renderFlyingArrows(camera, presentedFlight) {
        const {
            resonanceDraws,
            reducedMotion,
            resonanceVfx,
            arrowPresentation,
            finaleClock,
            arrows,
            arrowProgress,
            readPlayer,
        } = this.#ports;
        resonanceDraws.clear();
        const reduced = reducedMotion.matches;
        resonanceVfx.begin();
        arrowPresentation.render(
            finaleClock.started == null ? arrows : [],
            camera,
            arrowProgress,
            presentedFlight,
            (shot) => {
                if (ResonanceRules.isResonance(shot.shot)) this.#recordResonancePose(shot);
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
}

// The shrine narrates rendered combat. No timer runs in the host, so a
// stalled preview or a paused tab cannot advance its captions.
class PreviewCues {
    static #sceneCue(boss, player, arrows, units, last) {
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

    #lastTick = 0;
    #last = '';
    #show(tick, cue) {
        this.#lastTick = tick;
        this.#last = cue;
        parent.postMessage({ type: 'soulmori-demo-cue', cue }, location.origin);
    }
    narrate(tick, boss, player, arrows, units) {
        const last = this.#last;
        const elapsed = (tick - this.#lastTick) / RUNTIME.tickRate;
        if (!last || elapsed < 0) return this.#show(tick, 'intro');
        if (elapsed < 2.6) return;
        if (boss.state === 'DEAD') return;
        const next = PreviewCues.#sceneCue(boss, player, arrows, units, last);
        if (next) this.#show(tick, next);
        else if (elapsed >= 4) this.#show(tick, last === 'goal' ? 'intro' : 'goal');
    }
}

export class RaidFramePainter {
    #ports;
    #narrate;
    #demoAnnounced = false;
    #lastStatsAt = -1000;
    constructor({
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
        this.#ports = {
            boss,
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
        };
        this.#narrate = guidedPreview ? new PreviewCues() : null;
    }
    renderRaid({
        frameTimeMs,
        presentedFlight,
        alpha = 1,
        motionTick = Math.max(0, this.#ports.clock.simTick - 1 + alpha),
    }) {
        const {
            boss,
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
        } = this.#ports;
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
        if (preview && !this.#demoAnnounced) {
            this.#demoAnnounced = true;
            document.documentElement.dataset.showcaseReady = '1';
            if (parent !== window) parent.postMessage({ type: 'soulmori-demo-ready' }, '*');
        }
        this.#narrate?.narrate(clock.simTick, boss, readPlayer(), arrows, units);
        if (debug && frameTimeMs - this.#lastStatsAt >= 500) {
            this.#lastStatsAt = frameTimeMs;
            const boss = bossPresentation.getStats();
            debugStats.textContent = `${GAMEKIT_VERSION} · ${RUNTIME.tickRate} TPS (설정)\n${stats.line()}\n보스 ${boss.instances} 인스턴스 · ${boss.batches} 묶음 · ${boss.uploads} 버퍼 갱신\n영혼 ${units.length - 1} · 화살 ${arrows.length}\n식생·환경 인스턴스 ${artLandscape.counts.instances.toLocaleString()} · HDR ${artPost.hdr ? 'ON' : 'OFF'} · ${isArtEnabled() ? artPost.aaLabel : 'Canvas AA'}`;
        }
    }

    renderActorFrame(frameTimeMs, viewFrame) {
        const { registry, bossRoot, clock } = this.#ports;
        this.renderRaid({
            frameTimeMs,
            motionTick: registry.modelFor(viewFrame, bossRoot)?.flight ?? clock.simTick,
            presentedFlight: (arrow) => registry.modelFor(viewFrame, arrow)?.flight,
        });
    }
}

export function createRaidArrowPainter(options) {
    const owner = new RaidArrowPainter(options);
    return owner.renderFlyingArrows.bind(owner);
}
export function createRaidFramePainter(options) {
    return new RaidFramePainter(options);
}

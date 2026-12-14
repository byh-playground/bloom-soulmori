import { RUNTIME } from './simulation/rules.js';
import { RAID_RENDER_MIN_HZ } from './render-presentation.js';
import { PresentationRuntime } from '../vendor/gamekit/multiplayer.js';
import { createLoop, FramePacer } from '../vendor/gamekit/simloop.js';

export function createRaidOfflineLoop({
    stepMs,
    online,
    dungeon,
    session,
    sampleInput,
    resetInputs,
    loading,
    finaleClock,
    actors,
    renderRaid,
    renderActorFrame,
}) {
    const paintLocal = new FramePacer({ minHz: RAID_RENDER_MIN_HZ });
    const localView =
        !online && dungeon
            ? new PresentationRuntime({
                  stepMs: stepMs,
                  delayMs: stepMs,
                  clock: 'bounded',
              })
            : null;
    let localRoom = null;
    let localRevision = 0;
    return createLoop({
        session: session,
        rates: { baseHz: RUNTIME.tickRate, inputHz: RUNTIME.tickRate },
        getInput: sampleInput,
        onInputRelease: resetInputs,
        onError(error) {
            loading.hidden = false;
            loading.textContent = '게임 실행 오류: ' + error.message;
        },
        onAdvance({ tick }, submission, tickTimeMs) {
            if (!localView || !dungeon.active || finaleClock.started !== null) return;
            const reset = localRoom !== dungeon.roomKey;
            if (reset) {
                localRoom = dungeon.roomKey;
                localRevision++;
                actors.registry.reset();
            }
            localView.capture(
                {
                    revision: localRevision,
                    sequence: tick,
                    timeMs: tick * stepMs,
                    mode: reset ? 'reset' : 'continuous',
                    entities: actors.capture(),
                },
                tickTimeMs,
            );
        },
        render: (frame) => {
            if (!paintLocal.accept(frame.frameTimeMs)) return;
            if (!localView || localRoom === null || !dungeon.active || finaleClock.started !== null)
                return renderRaid(frame);
            const viewFrame = localView.frame(frame.frameTimeMs);
            actors.registry.present(viewFrame, () =>
                renderActorFrame(frame.frameTimeMs, viewFrame),
            );
        },
    });
}

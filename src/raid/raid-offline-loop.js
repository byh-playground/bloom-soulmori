import { RUNTIME } from './simulation/rules.js';
import { RAID_RENDER_MIN_HZ } from './render-presentation.js';
import { PresentationRuntime } from '../vendor/gamekit/multiplayer.js';
import { createLoop, FramePacer } from '../vendor/gamekit/simloop.js';

export class RaidOfflineLoop {
    #ports;
    #paintLocal;
    #localView;
    #localRoom = null;
    #localRevision = 0;
    #loop;
    constructor(ports) {
        this.#ports = ports;
        const { stepMs, online, dungeon, session, sampleInput, resetInputs, loading } = ports;
        this.#paintLocal = new FramePacer({ minHz: RAID_RENDER_MIN_HZ });
        this.#localView =
            !online && dungeon
                ? new PresentationRuntime({
                      stepMs: stepMs,
                      delayMs: stepMs,
                      clock: 'bounded',
                  })
                : null;
        this.#loop = createLoop({
            session: session,
            rates: { baseHz: RUNTIME.tickRate, inputHz: RUNTIME.tickRate },
            getInput: sampleInput,
            onInputRelease: resetInputs,
            onError(error) {
                loading.hidden = false;
                loading.textContent = '게임 실행 오류: ' + error.message;
            },
            onAdvance: this.#onAdvance.bind(this),
            render: this.#render.bind(this),
        });
    }
    get loop() {
        return this.#loop;
    }
    #onAdvance({ tick }, submission, tickTimeMs) {
        const { dungeon, finaleClock, actors, stepMs } = this.#ports,
            localView = this.#localView;
        if (!localView || !dungeon.active || finaleClock.started !== null) return;
        const reset = this.#localRoom !== dungeon.roomKey;
        if (reset) {
            this.#localRoom = dungeon.roomKey;
            this.#localRevision++;
            actors.registry.reset();
        }
        localView.capture(
            {
                revision: this.#localRevision,
                sequence: tick,
                timeMs: tick * stepMs,
                mode: reset ? 'reset' : 'continuous',
                entities: actors.capture(),
            },
            tickTimeMs,
        );
    }
    #render(frame) {
        const { dungeon, finaleClock, actors, renderRaid, renderActorFrame } = this.#ports,
            localView = this.#localView;
        if (!this.#paintLocal.accept(frame.frameTimeMs)) return;
        if (
            !localView ||
            this.#localRoom === null ||
            !dungeon.active ||
            finaleClock.started !== null
        )
            return renderRaid(frame);
        const viewFrame = localView.frame(frame.frameTimeMs);
        actors.registry.present(viewFrame, () => renderActorFrame(frame.frameTimeMs, viewFrame));
    }
}

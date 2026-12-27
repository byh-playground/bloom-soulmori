import { PresentationRuntime } from '../vendor/gamekit/multiplayer.js';
import { RaidRenderPose } from './render-presentation.js';

// Projected pose rows feed the same GameKit presentation clock as the
// in-page renderer, while the local predicted body applies the newest pose.
export class WorkerPoseInterpolation {
    #stepMs;
    #timeline;
    #tracks = new WeakMap();
    #live = [];
    #nextId = 0;
    #sequence = 0;
    #revision = 0;
    #snapshotAt = 0;
    #lastTick = -1;
    constructor(stepMs) {
        this.#stepMs = stepMs;
        this.#timeline = this.#makeTimeline();
    }
    #makeTimeline() {
        const stepMs = this.#stepMs;
        return new PresentationRuntime({
            stepMs,
            delayMs: stepMs,
            adaptiveMaxDelayMs: stepMs * 3,
            clock: 'bounded',
        });
    }
    static #copyPose(out, pose) {
        out.x = pose[0];
        out.y = pose[1];
        out.z = pose[2];
        out.rx = pose[3];
        out.ry = pose[4];
        out.rz = pose[5];
        out.sx = pose[6];
        out.sy = pose[7];
        out.sz = pose[8];
        out.flight = 0;
    }
    begin(now) {
        this.#snapshotAt = now;
        this.#live.length = 0;
    }
    sample(node, pose, visible, immediate = false) {
        let track = this.#tracks.get(node);
        if (!track) {
            track = {
                node,
                type: RaidRenderPose,
                id: String(++this.#nextId),
                generation: 0,
                source: {},
            };
            this.#tracks.set(node, track);
        }
        const wasVisible = node.visible;
        node.visible = visible;
        WorkerPoseInterpolation.#copyPose(track.source, pose);
        if (immediate || !visible || !wasVisible) RaidRenderPose.apply(node, track.source);
        if (visible && !immediate) this.#live.push(track);
    }
    end(tick) {
        const reset = this.#lastTick < 0 || tick < this.#lastTick;
        if (reset) {
            this.#revision++;
            this.#sequence = 0;
        }
        this.#timeline.capture(
            {
                revision: this.#revision,
                sequence: this.#sequence++,
                timeMs: tick * this.#stepMs,
                mode: reset ? 'reset' : 'continuous',
                entities: this.#live,
            },
            this.#snapshotAt,
        );
        this.#lastTick = tick;
    }
    update(now) {
        const frame = this.#timeline.frame(now);
        for (const track of this.#live) {
            const pose = frame.modelFor(track.source);
            if (pose) RaidRenderPose.apply(track.node, pose);
        }
        return frame;
    }
    reset() {
        this.#timeline = this.#makeTimeline();
        this.#tracks = new WeakMap();
        this.#live = [];
        this.#lastTick = -1;
    }
}

import { PresentationRuntime } from '../vendor/gamekit/multiplayer.js';
import { RaidRenderPose } from './render-presentation.js';

function copyPose(out, pose) {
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

// Projected pose rows feed the same GameKit presentation clock as the
// in-page renderer, while the local predicted body applies the newest pose.
export function createWorkerPoseInterpolation(stepMs) {
    const create = () =>
        new PresentationRuntime({
            stepMs,
            delayMs: stepMs,
            adaptiveMaxDelayMs: stepMs * 3,
            clock: 'bounded',
        });
    let timeline = create();
    let tracks = new WeakMap();
    let live = [];
    let nextId = 0;
    let sequence = 0;
    let revision = 0;
    let snapshotAt = 0;
    let lastTick = -1;
    return {
        begin(now) {
            snapshotAt = now;
            live.length = 0;
        },
        sample(node, pose, visible, immediate = false) {
            let track = tracks.get(node);
            if (!track) {
                track = {
                    node,
                    type: RaidRenderPose,
                    id: String(++nextId),
                    generation: 0,
                    source: {},
                };
                tracks.set(node, track);
            }
            const wasVisible = node.visible;
            node.visible = visible;
            copyPose(track.source, pose);
            if (immediate || !visible || !wasVisible) RaidRenderPose.apply(node, track.source);
            if (visible && !immediate) live.push(track);
        },
        end(tick) {
            const reset = lastTick < 0 || tick < lastTick;
            if (reset) {
                revision++;
                sequence = 0;
            }
            timeline.capture(
                {
                    revision,
                    sequence: sequence++,
                    timeMs: tick * stepMs,
                    mode: reset ? 'reset' : 'continuous',
                    entities: live,
                },
                snapshotAt,
            );
            lastTick = tick;
        },
        update(now) {
            const frame = timeline.frame(now);
            for (const track of live) {
                const pose = frame.modelFor(track.source);
                if (pose) RaidRenderPose.apply(track.node, pose);
            }
            return frame;
        },
        reset() {
            timeline = create();
            tracks = new WeakMap();
            live = [];
            lastTick = -1;
        },
    };
}

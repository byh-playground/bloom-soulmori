import {
    RaidRenderPose,
    applyRaidRenderPose,
    captureRaidRenderPose,
} from './render-presentation.js';
import { createRaidProjectileAuthority } from './raid-projectile-authority.js';

class ArrowPose extends RaidRenderPose {
    static capture(out, arrow) {
        return captureRaidRenderPose(out, arrow.group, arrow.readProgress(arrow));
    }
    static apply(arrow, pose) {
        applyRaidRenderPose(arrow.group, pose);
    }
}

export function createRaidProjectiles({ actors, ...options }) {
    return createRaidProjectileAuthority({
        ...options,
        // The instanced arrow batch reads local transforms. Its Group needs no scene traversal.
        onSpawn(arrow, readProgress) {
            arrow.readProgress = readProgress;
            actors.addEffect(null, arrow, ArrowPose);
        },
        onRelease: (arrow) => actors.removeEffect(arrow),
    });
}

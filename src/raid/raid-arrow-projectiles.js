import { RaidRenderPose } from './render-presentation.js';
import { RaidProjectileAuthority } from './raid-projectile-authority.js';

class ArrowPose extends RaidRenderPose {
    static capture(out, arrow) {
        return RaidRenderPose.captureTransform(out, arrow.group, arrow.readProgress(arrow));
    }
    static apply(arrow, pose) {
        RaidRenderPose.apply(arrow.group, pose);
    }
}

export class PresentedProjectileAuthority extends RaidProjectileAuthority {
    constructor({ actors, ...options }) {
        super({
            ...options,
            // The instanced arrow batch reads local transforms. Its Group needs no scene traversal.
            onSpawn(arrow, readProgress) {
                arrow.setProgressReader(readProgress);
                actors.addEffect(null, arrow, ArrowPose);
            },
            onRelease: (arrow) => actors.removeEffect(arrow),
        });
    }
}

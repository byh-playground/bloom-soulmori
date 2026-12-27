import { RaidSceneResources } from './raid-scene-resources.js';
import { UNIT_POSES } from './checkpoint.js';
import { RaidLimbPose } from './render-presentation.js';
import { RaidArcherFactory } from './raid-archer-authority.js';

export class PresentedArcherFactory extends RaidArcherFactory {
    constructor({ archerPresentation, actors, ...options }) {
        super({
            ...options,
            makePart: archerPresentation.makePart.bind(archerPresentation),
            dispose: RaidSceneResources.disposeGroup,
            onCreate(unit, mode) {
                const actor = actors.create(unit, { mode, poses: UNIT_POSES });
                actor.add(unit, RaidLimbPose);
            },
        });
    }
}

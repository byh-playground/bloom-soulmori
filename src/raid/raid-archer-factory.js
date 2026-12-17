import { disposeGroup } from './raid-scene-resources.js';
import { UNIT_POSES } from './checkpoint.js';
import { RaidLimbPose } from './render-presentation.js';
import { createRaidArcherAuthorityFactory } from './raid-archer-authority.js';

export function createRaidArcherFactory({ archerPresentation, actors, ...options }) {
    return createRaidArcherAuthorityFactory({
        ...options,
        makePart: archerPresentation.makePart,
        dispose: disposeGroup,
        onCreate(unit, mode) {
            const actor = actors.create(unit, { mode, poses: UNIT_POSES });
            actor.add(unit, RaidLimbPose);
        },
    });
}

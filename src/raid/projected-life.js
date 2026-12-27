import * as THREE from '../vendor/three/three.module.js';

// The pose mailbox can skip frames while the event lane retains every notification.
// A later revival clears the origin but deliberately keeps the last death tick.
export class ProjectedLifeFeedback {
    static apply({ kind, data }, { actorView, encounter, visual }) {
        const [id, value, deathTick] = data;
        const unit = actorView.archer(id);
        if (!unit || unit.deathTick !== deathTick) return;
        if (kind === 'fall' && unit.hp <= 0 && unit.deathOrigin) {
            encounter.deathFx.fall(
                unit,
                new THREE.Vector3(...value),
                visual.actors.units,
                actorView.wisps,
            );
        } else if (kind === 'rescue' && unit.hp > 0 && !unit.deathOrigin) {
            encounter.deathFx.rescue(unit, value);
        }
    }
}

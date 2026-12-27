import { ActorRegistry } from '../vendor/gamekit/multiplayer.js';
import { RaidRenderPose } from './render-presentation.js';

const RIG_POSES = ['root', 'rig'];

// 전투 액터의 표시, 보간, 롤백 보정 수명은 항상 같은 생성·제거 경로를 따른다.
export class RaidViewActors {
    #atlas;
    #registry;
    #fighters;
    #units;
    constructor(atlas) {
        this.#atlas = atlas;
        const registry = new ActorRegistry({ adapter: RaidRenderPose });
        this.#registry = registry;
        const fighters = new Map();
        this.#fighters = fighters;
        const units = [];
        this.#units = units;
        this.registry = registry;
        this.units = units;
        this.makePart = atlas.makePart.bind(atlas);
    }
    create(unit, { mode, adapter, poses = RIG_POSES } = {}) {
        const handle = this.#registry.create(unit.root, { mode, adapter });
        if (unit.rig) {
            this.#atlas.register(handle);
            this.#units.push(unit);
            handle.add(unit.rig);
        }
        this.#fighters.set(unit, { handle, poses, alive: unit.hp > 0 });
        return handle;
    }
    destroy(unit) {
        const entry = this.#fighters.get(unit);
        if (!entry) return;
        entry.handle.destroy();
        this.#fighters.delete(unit);
        if (unit.rig) {
            this.#atlas.unregister(unit.root);
            this.#units.splice(this.#units.indexOf(unit), 1);
        }
    }
    capture() {
        for (const [unit, entry] of this.#fighters) {
            const alive = unit.hp > 0;
            if (entry.alive !== alive) entry.handle.reset();
            entry.alive = alive;
        }
        return this.#registry.capture();
    }
    addEffect(parent, effect, adapter) {
        this.#registry.create(effect, { adapter });
        parent?.add(effect.group ?? effect);
    }
    removeEffect(effect) {
        this.#registry.destroy(effect);
        (effect.group ?? effect).removeFromParent();
    }
    forEachFighter(visit) {
        for (const [unit, { poses }] of this.#fighters) visit(unit, poses);
    }
}

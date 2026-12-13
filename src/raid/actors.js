import { ActorRegistry } from '../vendor/gamekit/multiplayer.js';
import { RaidRenderPose } from './render-presentation.js';

const RIG_POSES = ['root', 'rig'];

// 전투 액터의 표시, 보간, 롤백 보정 수명은 항상 같은 생성·제거 경로를 따른다.
export function createRaidActors(atlas) {
    const registry = new ActorRegistry({ adapter: RaidRenderPose });
    const fighters = new Map();
    const units = [];

    function create(unit, { mode, adapter, poses = RIG_POSES } = {}) {
        const handle = registry.create(unit.root, { mode, adapter });
        if (unit.rig) {
            atlas.register(handle);
            units.push(unit);
            handle.add(unit.rig);
        }
        fighters.set(unit, { handle, poses, alive: unit.hp > 0 });
        return handle;
    }

    function destroy(unit) {
        const entry = fighters.get(unit);
        if (!entry) return;
        entry.handle.destroy();
        fighters.delete(unit);
        if (unit.rig) {
            atlas.unregister(unit.root);
            units.splice(units.indexOf(unit), 1);
        }
    }

    function capture() {
        for (const [unit, entry] of fighters) {
            const alive = unit.hp > 0;
            if (entry.alive !== alive) entry.handle.reset();
            entry.alive = alive;
        }
        return registry.capture();
    }

    function addEffect(parent, effect, adapter) {
        registry.create(effect, { adapter });
        parent?.add(effect.group ?? effect);
    }

    function removeEffect(effect) {
        registry.destroy(effect);
        (effect.group ?? effect).removeFromParent();
    }

    return {
        create,
        destroy,
        capture,
        addEffect,
        removeEffect,
        registry,
        units,
        makePart: atlas.makePart,
        forEachFighter(visit) {
            for (const [unit, { poses }] of fighters) visit(unit, poses);
        },
    };
}

import { DungeonMobRig } from './mob-art.js';
import { DungeonRoomArt } from './room-art.js';
import { TrapFloorArt } from './trap-floor-art.js';
import { DungeonEncounter } from './simulation/encounter.js';
import { PreloadRegistry } from '../vendor/gamekit/three-kit.js';
import { MAX_DUNGEON_ROSTER } from './simulation/route.js';
import { DUNGEON_BOLT_CAPACITY } from './encounter-save.js';

export class DungeonEffectPool {
    #resources;
    static dungeonWarningGeometryIndex(kind, spec) {
        return spec.rushSpeed || spec.boltSpeed ? 0 : kind === 'lantern' ? 1 : 2;
    }

    static registerDungeonEffects(THREE, scene, preload) {
        let effects;
        preload.registerFactory(
            'dungeon-warnings-and-bolts',
            () => {
                const warningMaterial = new THREE.MeshBasicMaterial({
                    color: 0xffba70,
                    transparent: true,
                    opacity: 0.53,
                    depthWrite: false,
                    side: THREE.DoubleSide,
                });
                const geometries = [
                    new THREE.PlaneGeometry(1, 1),
                    new THREE.RingGeometry(0.87, 1, 32),
                    new THREE.RingGeometry(0.87, 1, 16, 1, Math.PI, Math.PI),
                ];
                const sporeGeometry = new THREE.BoxGeometry(0.43, 0.43, 0.43);
                const sporeMaterial = new THREE.MeshBasicMaterial({ color: 0xffcb98 });
                const warnings = [];
                const bolts = [];
                for (let i = 0; i < MAX_DUNGEON_ROSTER; i++)
                    warnings.push(
                        new THREE.Mesh(geometries[i % geometries.length], warningMaterial),
                    );
                for (let i = 0; i < DUNGEON_BOLT_CAPACITY; i++)
                    bolts.push(new THREE.Mesh(sporeGeometry, sporeMaterial));
                effects = { geometries, warnings, bolts };
                return effects;
            },
            {
                async sample({ warnings, bolts }, draw) {
                    const sample = [...warnings.slice(0, 3), bolts[0]];
                    scene.add(...sample);
                    try {
                        await draw();
                    } finally {
                        scene.remove(...sample);
                    }
                },
            },
        );
        // Factory allocation is synchronous; actual rendering begins after preload.prepare().
        return effects;
    }

    constructor(THREE, scene, preload) {
        this.#resources = DungeonEffectPool.registerDungeonEffects(THREE, scene, preload);
    }
    takeWarning(kind, spec, errorMessage = '던전 경고 표시 한도를 초과했습니다.') {
        const warning = this.#resources.warnings.pop();
        if (!warning) throw Error(errorMessage);
        warning.geometry =
            this.#resources.geometries[DungeonEffectPool.dungeonWarningGeometryIndex(kind, spec)];
        return warning;
    }
    takeBolt(errorMessage = '던전 탄환 표시 한도를 초과했습니다.') {
        const bolt = this.#resources.bolts.pop();
        if (!bolt) throw Error(errorMessage);
        return bolt;
    }
    releaseWarning(warn) {
        this.#resources.warnings.push(warn);
    }
    releaseBolt(bolt) {
        this.#resources.bolts.push(bolt);
    }
    updateWarningGeometry(warn, kind, spec) {
        warn.geometry =
            this.#resources.geometries[DungeonEffectPool.dungeonWarningGeometryIndex(kind, spec)];
    }
}
export class DungeonPresentation {
    #THREE;
    #actors;
    #view;
    #trap;
    #pool;
    #mobArt = new WeakMap();
    constructor(THREE, scene, makeBox, actors, preload) {
        this.#THREE = THREE;
        this.#actors = actors;
        this.#view = new DungeonRoomArt(THREE, scene, makeBox);
        this.#trap = new TrapFloorArt(THREE, this.#view.world);
        this.#pool = new DungeonEffectPool(THREE, scene, preload);
    }

    setRoomVisible(visible) {
        this.#view.world.visible = visible;
    }
    updateDoors(entry, remaining) {
        this.#view.updateDoors(entry, remaining);
    }
    drawTrap(frame) {
        this.#trap.draw(frame);
    }
    createMob(m, scale) {
        const art = new DungeonMobRig(this.#THREE, m.kind, this.#actors.makePart);
        this.#mobArt.set(m, art);
        m.rig = art.rig;
        m.root.add(art.rig);
        art.rig.scale.setScalar(scale);
    }
    registerMob(m) {
        const actor = this.#actors.create(m);
        for (const part of this.#mobArt.get(m).movingParts) actor.add(part);
    }
    hideMob(m) {
        this.#actors.destroy(m);
    }
    removeMob(m) {
        this.#actors.destroy(m);
        m.warn.removeFromParent();
        m.warn.position.set(0, 0, 0);
        m.warn.rotation.set(0, 0, 0);
        m.warn.scale.set(1, 1, 1);
        m.warn.visible = true;
        this.#pool.releaseWarning(m.warn);
        for (const part of this.#mobArt.get(m).rig.children) part.material.dispose();
        this.#mobArt.delete(m);
    }
    poseMob(m, clock, scale) {
        const art = this.#mobArt.get(m);
        art.animate({ phase: m.phase, age: m.age, walking: m.walking, clock });
        if (scale === 1) return;
        art.rig.scale.y *= scale;
        art.rig.rotation.z = m.flight ? Math.sin(m.flight.age * 12) * 0.53 : 0;
    }
    createWarning(kind, spec) {
        const warn = this.#pool.takeWarning(kind, spec);
        this.#view.world.add(warn);
        return warn;
    }
    createBolt(position) {
        const mesh = this.#pool.takeBolt();
        mesh.position.fromArray(position);
        this.#actors.addEffect(this.#view.world, mesh);
        return mesh;
    }
    removeBolt(mesh) {
        this.#actors.removeEffect(mesh);
        this.#pool.releaseBolt(mesh);
    }
}
export class PresentedDungeonEncounter extends DungeonEncounter {
    constructor(THREE, scene, makeBox, seed, actors, preload = new PreloadRegistry()) {
        super(THREE, seed, new DungeonPresentation(THREE, scene, makeBox, actors, preload));
    }
}

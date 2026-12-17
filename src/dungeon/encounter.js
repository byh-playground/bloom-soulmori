import { createDungeonMob } from './mob-art.js';
import { createDungeonRoomArt } from './room-art.js';
import { createTrapFloorArt } from './trap-floor-art.js';
import { createDungeonAuthority } from './simulation/encounter.js';
import { PreloadRegistry } from '../vendor/gamekit/three-kit.js';
import { MAX_DUNGEON_ROSTER } from './simulation/route.js';
import { DUNGEON_BOLT_CAPACITY } from './encounter-save.js';

export function dungeonWarningGeometryIndex(kind, spec) {
    return spec.rushSpeed || spec.boltSpeed ? 0 : kind === 'lantern' ? 1 : 2;
}

export function registerDungeonEffects(THREE, scene, preload) {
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
                warnings.push(new THREE.Mesh(geometries[i % geometries.length], warningMaterial));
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

function createDungeonPresentation(THREE, scene, makeBox, actors, preload) {
    const view = createDungeonRoomArt(THREE, scene, makeBox);
    const drawTrap = createTrapFloorArt(THREE, view.world);
    const mobArt = new WeakMap();
    const { geometries, warnings, bolts } = registerDungeonEffects(THREE, scene, preload);
    return {
        setRoomVisible(visible) {
            view.world.visible = visible;
        },
        updateDoors(entry, remaining) {
            view.updateDoors(entry, remaining);
        },
        drawTrap,
        createMob(m, scale) {
            const art = createDungeonMob(THREE, m.kind, actors.makePart);
            mobArt.set(m, art);
            m.rig = art.rig;
            m.root.add(art.rig);
            art.rig.scale.setScalar(scale);
        },
        registerMob(m) {
            const actor = actors.create(m);
            for (const part of mobArt.get(m).movingParts) actor.add(part);
        },
        hideMob(m) {
            actors.destroy(m);
        },
        removeMob(m) {
            actors.destroy(m);
            m.warn.removeFromParent();
            m.warn.position.set(0, 0, 0);
            m.warn.rotation.set(0, 0, 0);
            m.warn.scale.set(1, 1, 1);
            m.warn.visible = true;
            warnings.push(m.warn);
            for (const part of mobArt.get(m).rig.children) part.material.dispose();
            mobArt.delete(m);
        },
        poseMob(m, clock, scale) {
            const art = mobArt.get(m);
            art.animate({ ...m, rig: art.rig, clock });
            if (scale === 1) return;
            art.rig.scale.y *= scale;
            art.rig.rotation.z = m.flight ? Math.sin(m.flight.age * 12) * 0.53 : 0;
        },
        createWarning(kind, spec) {
            const kindIndex = dungeonWarningGeometryIndex(kind, spec);
            const warn = warnings.pop();
            if (!warn) throw Error('던전 경고 표시 한도를 초과했습니다.');
            warn.geometry = geometries[kindIndex];
            view.world.add(warn);
            return warn;
        },
        createBolt(position) {
            const mesh = bolts.pop();
            if (!mesh) throw Error('던전 탄환 표시 한도를 초과했습니다.');
            mesh.position.fromArray(position);
            actors.addEffect(view.world, mesh);
            return mesh;
        },
        removeBolt(mesh) {
            actors.removeEffect(mesh);
            bolts.push(mesh);
        },
    };
}

export function createDungeonEncounter(
    THREE,
    scene,
    makeBox,
    seed,
    actors,
    preload = new PreloadRegistry(),
) {
    return createDungeonAuthority(
        THREE,
        seed,
        createDungeonPresentation(THREE, scene, makeBox, actors, preload),
    );
}

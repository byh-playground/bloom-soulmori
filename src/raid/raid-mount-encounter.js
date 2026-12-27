import { RaidEncounter } from './simulation/raid-encounter-state.js';
import { createDeathPresentation } from './death-presentation.js';
import { createGroundWarning } from './ground-warning.js';
import { BOSS_POSES } from './checkpoint.js';
import { RaidRenderPose, captureRaidRenderPose } from './render-presentation.js';
import * as THREE from 'three';
import { DEFINITIONS } from '../progression/model.js';

// Owns boss, motion probes, warning shapes and stage creature construction.

export function prepareBossState({ encounter, foundation, options, visual }) {
    Object.assign(
        encounter,
        new RaidEncounter(THREE, {
            dungeonTier: options.dungeonTier,
            launchSeed: options.launchSeed,
            form: foundation.form,
            makePart: visual.bossPresentation.makePart.bind(visual.bossPresentation),
        }),
    );
    encounter.equippedWeapon = options.activeRun?.loadout.weapon
        ? DEFINITIONS[options.activeRun.loadout.weapon.defId].name
        : '기본 활';
    encounter.finale = document.getElementById('raid-finale');
    encounter.finaleClock = { started: null, lastFrame: 0 };
    encounter.deathFx = createDeathPresentation(
        THREE,
        visual.scene,
        visual.camera,
        visual.camOffset,
        encounter.boss,
    );
    encounter.renderBackups = (foundation.form === 'storm' ? BOSS_POSES : ['root']).map((key) => ({
        node: encounter.boss[key],
        pose: {},
    }));
}

export function prepareBossWarnings({ encounter, options, population, visual }) {
    encounter.telegraph = new THREE.Group();
    encounter.warning = createGroundWarning(THREE, !options.preview && !visual.referenceArt);
    encounter.telegraph.add(encounter.warning.disk);
    encounter.telegraph.position.y = 0.075;
    encounter.telegraph.visible = false;
    visual.scene.add(encounter.telegraph);
    // Two ground-level wind fronts are swept by the arms, rather than stretching the arm meshes.
    // Preallocate once. The same sweep interval drives the visual and hit test.
    encounter.WIND_SEGMENTS = 16;
    encounter.windVertices = new Float32Array(2 * encounter.WIND_SEGMENTS * 9);
    encounter.windGeometry = new THREE.BufferGeometry();
    encounter.windGeometry.setAttribute(
        'position',
        new THREE.BufferAttribute(encounter.windVertices, 3).setUsage(THREE.DynamicDrawUsage),
    );
    encounter.sweepWind = new THREE.Mesh(
        encounter.windGeometry,
        new THREE.MeshBasicMaterial({
            color: 0xb3edff,
            side: THREE.DoubleSide,
            transparent: true,
            opacity: 0.34,
            depthWrite: false,
        }),
    );
    encounter.sweepWind.frustumCulled = false;
    encounter.sweepWind.visible = false;
    visual.scene.add(encounter.sweepWind);
    class BossPose extends RaidRenderPose {
        static capture(out, node, phase) {
            captureRaidRenderPose(out, node, population.clock.simTick);
            if (phase === 'snapshot')
                out.ry = encounter.motion.get(population.clock.simTick)?.yaw ?? out.ry;
            return out;
        }
    }
    encounter.bossActor = visual.actors.create(encounter.boss, {
        adapter: BossPose,
        poses: BOSS_POSES,
    });
    for (const part of ['torso', 'leftLeg', 'rightLeg', 'leftArmPivot', 'rightArmPivot'])
        encounter.bossActor.add(encounter.boss[part]);
    visual.scene.add(encounter.boss.root);
}

export async function loadBossCreature({ encounter, foundation, visual }) {
    encounter.creatureFactory =
        foundation.form === 'bear'
            ? (await import('./bear.js')).BearRig.createBear
            : foundation.charge
              ? (await import('./boar.js')).BoarRig.createBoar
              : foundation.form === 'toad'
                ? (await import('./toad.js')).ToadRig.createToad
                : foundation.form === 'wyvern'
                  ? (await import('./wyvern.js')).WyvernRig.createWyvern
                  : null;
    encounter.creature = encounter.creatureFactory?.(THREE);
    encounter.twin = foundation.twins ? encounter.creatureFactory(THREE, true) : null;
    if (encounter.creature) {
        encounter.boss.torso.visible =
            encounter.boss.leftLeg.visible =
            encounter.boss.rightLeg.visible =
                false;
        encounter.boss.root.add(encounter.creature.root);
        if (encounter.twin) {
            encounter.boss.root.position.z = -10;
            visual.scene.add(encounter.twin.root);
        }
    } else visual.bossPresentation.register(encounter.boss.root);
}

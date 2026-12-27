import { RaidEncounter } from './simulation/raid-encounter-state.js';
import { DeathPresentation } from './death-presentation.js';
import { createGroundWarning } from './ground-warning.js';
import { BOSS_POSES } from './checkpoint.js';
import { RaidRenderPose, captureRaidRenderPose } from './render-presentation.js';
import * as THREE from 'three';
import { DEFINITIONS } from '../progression/model.js';

// Owns boss, motion probes, warning shapes and stage creature construction.

export class RaidEncounterMount {
    #authority;
    get tierCombat() {
        return this.#authority.tierCombat;
    }
    get boss() {
        return this.#authority.boss;
    }
    get raid() {
        return this.#authority.raid;
    }
    get limitTicks() {
        return this.#authority.limitTicks;
    }
    get lootTicks() {
        return this.#authority.lootTicks;
    }
    get clamp() {
        return this.#authority.clamp;
    }
    get planarDistance() {
        return this.#authority.planarDistance;
    }
    get wrapAngle() {
        return this.#authority.wrapAngle;
    }
    get toward() {
        return this.#authority.toward;
    }
    get giant() {
        return this.#authority.giant;
    }
    get chestMain() {
        return this.#authority.chestMain;
    }
    get motion() {
        return this.#authority.motion;
    }
    prepareBossState({ foundation, options, visual }) {
        const encounter = this;

        this.#authority = new RaidEncounter(THREE, {
            dungeonTier: options.dungeonTier,
            launchSeed: options.launchSeed,
            form: foundation.form,
            makePart: visual.bossPresentation.makePart.bind(visual.bossPresentation),
        });
        encounter.equippedWeapon = options.activeRun?.loadout.weapon
            ? DEFINITIONS[options.activeRun.loadout.weapon.defId].name
            : '기본 활';
        encounter.finale = document.getElementById('raid-finale');
        encounter.finaleClock = { started: null, lastFrame: 0 };
        encounter.deathFx = new DeathPresentation(
            THREE,
            visual.scene,
            visual.camera,
            visual.camOffset,
            encounter.boss,
        );
        encounter.renderBackups = (foundation.form === 'storm' ? BOSS_POSES : ['root']).map(
            (key) => ({
                node: encounter.boss[key],
                pose: {},
            }),
        );
    }
    prepareBossWarnings({ options, population, visual }) {
        const encounter = this;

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
    async loadBossCreature({ foundation, visual }) {
        const encounter = this;

        encounter.creatureFactory = await loadBossCreature(foundation);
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
}

// Named preload-only adapter: preserve the central GPU-module admission registry.
async function loadBossCreature(foundation) {
    return;
    foundation.form === 'bear'
        ? (await import('./bear.js')).BearRig.createBear
        : foundation.charge
          ? (await import('./boar.js')).BoarRig.createBoar
          : foundation.form === 'toad'
            ? (await import('./toad.js')).ToadRig.createToad
            : foundation.form === 'wyvern'
              ? (await import('./wyvern.js')).WyvernRig.createWyvern
              : null;
}

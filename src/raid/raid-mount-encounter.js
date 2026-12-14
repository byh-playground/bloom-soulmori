import { buildGiantRig } from './giant-rig.js';
import { createBossMotion } from './boss-motion.js';
import { createDeathPresentation } from './death-presentation.js';
import { createGroundWarning } from './ground-warning.js';
import { DUNGEON, time } from './simulation/rules.js';
import { BOSS_POSES } from './checkpoint.js';
import { RAID_LOOT_GRACE_MS } from './network-settings.js';
import { RaidRenderPose, captureRaidRenderPose } from './render-presentation.js';
import * as THREE from 'three';
import { DEFINITIONS, tierInfo } from '../progression/model.js';

// Owns boss, motion probes, warning shapes and stage creature construction.

export function prepareBossState({ encounter, foundation, options, visual }) {
    encounter.boss = {
        root: new THREE.Group(),
        torso: new THREE.Group(),
        head: new THREE.Group(),
        leftLeg: new THREE.Group(),
        rightLeg: new THREE.Group(),
        rightArmPivot: new THREE.Group(),
        drillBit: new THREE.Group(),
        leftArmPivot: new THREE.Group(),
        coreMesh: null,
        armorChunks: [],
        hp: tierInfo(options.dungeonTier).hp,
        maxHp: tierInfo(options.dungeonTier).hp,
        phase2: false,
        hitReaction: 0,
        state: 'IDLE',
        stateTimer: 0,
        rangedCooldown: 0,
        sinceVolley: 0,
        action: null,
        basicCount: 0,
        specialCount: 0,
        patternSeed: options.launchSeed,
        lastRoll: {},
        staggerDamage: 0,
        staggerCooldown: 0,
        downTimer: 0,
    };
    encounter.tierCombat = tierInfo(options.dungeonTier);
    encounter.equippedWeapon = options.activeRun?.loadout.weapon
        ? DEFINITIONS[options.activeRun.loadout.weapon.defId].name
        : '기본 활';
    encounter.raid = {
        status: 'playing',
        reason: null,
        resultClock: 0,
        finishedAt: null,
        lootUntil: null,
    };
    encounter.limitTicks = time.ceilTicks(DUNGEON.raidLimitMs);
    encounter.lootTicks = time.ceilTicks(RAID_LOOT_GRACE_MS);
    encounter.finale = document.getElementById('raid-finale');
    encounter.finaleClock = { started: null, lastFrame: 0 };
    encounter.deathFx = createDeathPresentation(
        THREE,
        visual.scene,
        visual.camera,
        visual.camOffset,
        encounter.boss,
    );
    encounter.clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    encounter.planarDistance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
    encounter.wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));
    encounter.toward = (a, b) => new THREE.Vector3(b.x - a.x, 0, b.z - a.z);
    encounter.giant = buildGiantRig(
        THREE,
        encounter.boss,
        visual.bossPresentation,
        foundation.form,
    );
    ({ chestMain: encounter.chestMain } = encounter.giant);
    encounter.motion = createBossMotion();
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
            ? (await import('./bear.js')).createBear
            : foundation.charge
              ? (await import('./boar.js')).createBoar
              : foundation.form === 'toad'
                ? (await import('./toad.js')).createToad
                : foundation.form === 'wyvern'
                  ? (await import('./wyvern.js')).createWyvern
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

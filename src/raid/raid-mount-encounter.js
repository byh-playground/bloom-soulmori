import { buildGiantRig } from './giant-rig.js';
import { createBossMotion } from './boss-motion.js';
import { createDeathPresentation } from './death-presentation.js';
import { createGroundWarning } from './ground-warning.js';
import { DUNGEON, time } from './rules.js';
import { BOSS_POSES } from './checkpoint.js';
import { RAID_LOOT_GRACE_MS } from './network-settings.js';
import { RaidRenderPose, captureRaidRenderPose } from './render-presentation.js';
import * as THREE from 'three';
import { DEFINITIONS, tierInfo } from '../progression/model.js';

// Owns boss, motion probes, warning shapes and stage creature construction.

export function prepareBossState(mountState) {
    mountState.encounter.boss = {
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
        hp: tierInfo(mountState.options.dungeonTier).hp,
        maxHp: tierInfo(mountState.options.dungeonTier).hp,
        phase2: false,
        hitReaction: 0,
        state: 'IDLE',
        stateTimer: 0,
        rangedCooldown: 0,
        sinceVolley: 0,
        action: null,
        basicCount: 0,
        specialCount: 0,
        patternSeed: mountState.options.launchSeed,
        lastRoll: {},
        staggerDamage: 0,
        staggerCooldown: 0,
        downTimer: 0,
    };
    mountState.encounter.tierCombat = tierInfo(mountState.options.dungeonTier);
    mountState.encounter.equippedWeapon = mountState.options.activeRun?.loadout.weapon
        ? DEFINITIONS[mountState.options.activeRun.loadout.weapon.defId].name
        : '기본 활';
    mountState.encounter.raid = {
        status: 'playing',
        reason: null,
        resultClock: 0,
        finishedAt: null,
        lootUntil: null,
    };
    mountState.encounter.limitTicks = time.ceilTicks(DUNGEON.raidLimitMs);
    mountState.encounter.lootTicks = time.ceilTicks(RAID_LOOT_GRACE_MS);
    mountState.encounter.finale = document.getElementById('raid-finale');
    mountState.encounter.finaleClock = { started: null, lastFrame: 0 };
    mountState.encounter.deathFx = createDeathPresentation(
        THREE,
        mountState.visual.scene,
        mountState.visual.camera,
        mountState.visual.camOffset,
        mountState.encounter.boss,
    );
    mountState.encounter.clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    mountState.encounter.planarDistance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
    mountState.encounter.wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));
    mountState.encounter.toward = (a, b) => new THREE.Vector3(b.x - a.x, 0, b.z - a.z);
    mountState.encounter.giant = buildGiantRig(
        THREE,
        mountState.encounter.boss,
        mountState.visual.bossPresentation,
        mountState.foundation.form,
    );
    ({ chestMain: mountState.encounter.chestMain } = mountState.encounter.giant);
    mountState.encounter.motion = createBossMotion();
    mountState.encounter.renderBackups = (
        mountState.foundation.form === 'storm' ? BOSS_POSES : ['root']
    ).map((key) => ({
        node: mountState.encounter.boss[key],
        pose: {},
    }));
}

export function prepareBossWarnings(mountState) {
    mountState.encounter.telegraph = new THREE.Group();
    mountState.encounter.warning = createGroundWarning(
        THREE,
        !mountState.options.preview && !mountState.visual.referenceArt,
    );
    mountState.encounter.telegraph.add(mountState.encounter.warning.disk);
    mountState.encounter.telegraph.position.y = 0.075;
    mountState.encounter.telegraph.visible = false;
    mountState.visual.scene.add(mountState.encounter.telegraph);
    // Two ground-level wind fronts are swept by the arms, rather than stretching the arm meshes.
    // Preallocate once. The same sweep interval drives the visual and hit test.
    mountState.encounter.WIND_SEGMENTS = 16;
    mountState.encounter.windVertices = new Float32Array(
        2 * mountState.encounter.WIND_SEGMENTS * 9,
    );
    mountState.encounter.windGeometry = new THREE.BufferGeometry();
    mountState.encounter.windGeometry.setAttribute(
        'position',
        new THREE.BufferAttribute(mountState.encounter.windVertices, 3).setUsage(
            THREE.DynamicDrawUsage,
        ),
    );
    mountState.encounter.sweepWind = new THREE.Mesh(
        mountState.encounter.windGeometry,
        new THREE.MeshBasicMaterial({
            color: 0xb3edff,
            side: THREE.DoubleSide,
            transparent: true,
            opacity: 0.34,
            depthWrite: false,
        }),
    );
    mountState.encounter.sweepWind.frustumCulled = false;
    mountState.encounter.sweepWind.visible = false;
    mountState.visual.scene.add(mountState.encounter.sweepWind);
    mountState.encounter.pendingSweepWind = { dirty: false, radius: 0, middle: 0, halfAngle: 0 };
    class BossPose extends RaidRenderPose {
        static capture(out, node, phase) {
            captureRaidRenderPose(out, node, mountState.population.clock.simTick);
            if (phase === 'snapshot')
                out.ry =
                    mountState.encounter.motion.get(mountState.population.clock.simTick)?.yaw ??
                    out.ry;
            return out;
        }
    }
    mountState.encounter.bossActor = mountState.visual.actors.create(mountState.encounter.boss, {
        adapter: BossPose,
        poses: BOSS_POSES,
    });
    for (const part of ['torso', 'leftLeg', 'rightLeg', 'leftArmPivot', 'rightArmPivot'])
        mountState.encounter.bossActor.add(mountState.encounter.boss[part]);
    mountState.visual.scene.add(mountState.encounter.boss.root);
}

export async function loadBossCreature(mountState) {
    mountState.encounter.creatureFactory =
        mountState.foundation.form === 'bear'
            ? (await import('./bear.js')).createBear
            : mountState.foundation.charge
              ? (await import('./boar.js')).createBoar
              : mountState.foundation.form === 'toad'
                ? (await import('./toad.js')).createToad
                : mountState.foundation.form === 'wyvern'
                  ? (await import('./wyvern.js')).createWyvern
                  : null;
    mountState.encounter.creature = mountState.encounter.creatureFactory?.(THREE);
    mountState.encounter.twin = mountState.foundation.twins
        ? mountState.encounter.creatureFactory(THREE, true)
        : null;
    if (mountState.encounter.creature) {
        mountState.encounter.boss.torso.visible =
            mountState.encounter.boss.leftLeg.visible =
            mountState.encounter.boss.rightLeg.visible =
                false;
        mountState.encounter.boss.root.add(mountState.encounter.creature.root);
        if (mountState.encounter.twin) {
            mountState.encounter.boss.root.position.z = -10;
            mountState.visual.scene.add(mountState.encounter.twin.root);
        }
    } else mountState.visual.bossPresentation.register(mountState.encounter.boss.root);
}

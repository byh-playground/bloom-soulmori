import { deterministicMath as fixedMath } from '../../vendor/gamekit/deterministic.js';
import { DungeonTier } from '../../progression/model.js';
import { createBossMotion } from '../boss-motion.js';
import { buildGiantRig } from '../giant-rig.js';
import { RAID_LOOT_GRACE_MS } from '../network-settings.js';
import { DUNGEON, time } from './rules.js';

// The checkpoint and collision rig only need transforms. The view can supply
// meshes for these same parts, but worker state never needs a renderer.
export function createRaidEncounterState(
    THREE,
    { dungeonTier, launchSeed, form, makePart = () => new THREE.Group() },
) {
    const tierCombat = DungeonTier.tierInfo(dungeonTier);
    const boss = {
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
        hp: tierCombat.hp,
        maxHp: tierCombat.hp,
        phase2: false,
        hitReaction: 0,
        state: 'IDLE',
        stateTimer: 0,
        rangedCooldown: 0,
        sinceVolley: 0,
        action: null,
        basicCount: 0,
        specialCount: 0,
        patternSeed: launchSeed,
        lastRoll: {},
        staggerDamage: 0,
        staggerCooldown: 0,
        downTimer: 0,
    };
    const giant = buildGiantRig(THREE, boss, { makePart }, form);
    return {
        tierCombat,
        boss,
        raid: {
            status: 'playing',
            reason: null,
            resultClock: 0,
            finishedAt: null,
            lootUntil: null,
        },
        limitTicks: time.ceilTicks(DUNGEON.raidLimitMs),
        lootTicks: time.ceilTicks(RAID_LOOT_GRACE_MS),
        clamp: (v, lo, hi) => Math.max(lo, Math.min(hi, v)),
        planarDistance: (a, b) => fixedMath.hypot(a.x - b.x, a.z - b.z),
        wrapAngle: (a) => fixedMath.atan2(fixedMath.sin(a), fixedMath.cos(a)),
        toward: (a, b) => new THREE.Vector3(b.x - a.x, 0, b.z - a.z),
        giant,
        chestMain: giant.chestMain,
        motion: createBossMotion(),
    };
}

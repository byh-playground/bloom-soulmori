import { RaidBoss } from './boss-runtime.js';
import { deterministicMath as fixedMath } from '../../vendor/gamekit/deterministic.js';
import { DungeonTier } from '../../progression/model.js';
import { BossMotion } from '../boss-motion.js';
import { buildGiantRig } from '../giant-rig.js';
import { RAID_LOOT_GRACE_MS } from '../network-settings.js';
import { DUNGEON, time } from './rules.js';

// The checkpoint and collision rig only need transforms. The view can supply
// meshes for these same parts, but worker state never needs a renderer.
export class RaidEncounter {
    static clamp(v, lo, hi) {
        return Math.max(lo, Math.min(hi, v));
    }
    static planarDistance(a, b) {
        return fixedMath.hypot(a.x - b.x, a.z - b.z);
    }
    static wrapAngle(a) {
        return fixedMath.atan2(fixedMath.sin(a), fixedMath.cos(a));
    }
    static toward(THREE, a, b) {
        return new THREE.Vector3(b.x - a.x, 0, b.z - a.z);
    }
    constructor(THREE, { dungeonTier, launchSeed, form, makePart = () => new THREE.Group() }) {
        const tierCombat = DungeonTier.tierInfo(dungeonTier);
        const boss = new RaidBoss(THREE, tierCombat, launchSeed);
        const giant = buildGiantRig(THREE, boss, { makePart }, form);
        Object.assign(this, {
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
            clamp: RaidEncounter.clamp,
            planarDistance: RaidEncounter.planarDistance,
            wrapAngle: RaidEncounter.wrapAngle,
            toward: RaidEncounter.toward.bind(null, THREE),
            giant,
            chestMain: giant.chestMain,
            motion: new BossMotion(),
        });
    }
}

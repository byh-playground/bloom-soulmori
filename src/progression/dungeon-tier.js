import { deterministicMath } from '../vendor/gamekit/deterministic.js';
import { LOOT, BASE } from './equipment-catalog.js';

export class DungeonTier {
    static scaleTier(tier) {
        return deterministicMath.pow(LOOT.scale, tier - 1);
    }
    static tierInfo(tier) {
        return {
            tier,
            scale: DungeonTier.scaleTier(tier),
            hp: Math.round(BASE.bossHp * DungeonTier.scaleTier(tier)),
            damage: Math.round(BASE.bossDamage * DungeonTier.scaleTier(tier)),
            armor: Math.round(20 * (DungeonTier.scaleTier(tier) - 1)),
            attackMin: Math.round(20 * DungeonTier.scaleTier(tier)),
            attackMax: Math.round(30 * DungeonTier.scaleTier(tier)),
        };
    }
}

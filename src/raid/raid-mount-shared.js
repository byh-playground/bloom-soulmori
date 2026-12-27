// Shared raid constants and pure small operations. No state is retained between runs.
export const ROLLBACK_BLEND_MS = 100;

export const BOSS_FLASH_INTENSITY = 0.95;

export function resolveBossDamage(damage, boosted, volley) {
    if (volley) return boosted ? volley.resonanceBoosted : damage;
    return Math.round(damage * (boosted ? 1.35 : 1));
}

// Shared raid constants and pure small operations. No state is retained between runs.
export const ROLLBACK_BLEND_MS = 100;

export const BOSS_FLASH_INTENSITY = 0.95;

export function spendRoll(unit, time) {
    unit.dashCharges--;
    if (unit.dashCooldown <= 0) unit.dashCooldown = time.start(unit.dash.cooldownMs);
}

export function consumeSeed(unit) {
    const damage = unit.seedDamage;
    unit.seedClock = unit.seedDamage = 0;
    return damage;
}

export function resolveBossDamage(damage, boosted, volley) {
    if (volley) return boosted ? volley.resonanceBoosted : damage;
    return Math.round(damage * (boosted ? 1.35 : 1));
}

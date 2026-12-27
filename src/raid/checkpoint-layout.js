// Shared binary record layout; never reorder without a compatibility change.
export const STATS = ['hp', 'maxHp', 'shieldHp', 'attackRange', 'moveSpeed', 'attackIntervalMs'];
export const DYNAMIC_FIELDS = [
    'soulRemaining',
    'shotCharge',
    'shotCount',
    'resonanceCharge',
    'resonanceStillMs',
    'recoilAnim',
    'lastShotScatter',
    'dashCharges',
    'dashCooldown',
    'dashVisualClock',
    'seedClock',
    'seedDamage',
    'dashRemaining',
    'airVel',
    'airborne',
    'airTime',
    'landing',
    'impactProtection',
    'reviveRemaining',
    'deathClock',
    'deathTick',
    'emergence',
    'emergenceDurationMs',
    'emergenceKind',
    'emergenceCorrected',
    'aiEvadeCast',
    'aiWarningCast',
    'aiWarningTick',
    'preferredRange',
    'strafeSign',
    'walkTime',
    'offline',
];
export const UNIT_VECTORS = [
    'vel',
    'dashDirection',
    'lastMove',
    'deathOrigin',
    'emergenceDirection',
    'birthOrigin',
    'emergenceTarget',
];
export const UNIT_POSES = Object.freeze([
    'root',
    'rig',
    'legL',
    'legR',
    'armL',
    'armR',
    'bowPivot',
    'bowString',
    'nockedArrow',
]);
export const UNIT_FLAGS = new Set(['lastShotScatter', 'airborne', 'emergenceCorrected', 'offline']);
export const POSE_WORDS = 10;
export const MAX_UNIT_WORDS =
    4 + DYNAMIC_FIELDS.length + UNIT_VECTORS.length * 4 + UNIT_POSES.length * POSE_WORDS;
export const ARROW_WORDS = 15 + POSE_WORDS;
export const WISP_WORDS = 7;
export class CheckpointLayout {
    static scalar(value) {
        return Number.isFinite(value) ? value + 0 : null;
    }
}

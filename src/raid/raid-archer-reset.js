import { setRaidArcherFlip } from './raid-archer-controls.js';

export function resetArcherAction(u) {
    u.reviveRemaining = u.deathClock = u.dashCooldown = u.dashRemaining = u.landing = 0;
    u.dashCharges = u.dash.charges;
    u.dashVisualClock = 0;
    u.shotCharge = u.shotCount = 0;
    u.resonanceStillMs = 0;
    u.recoilAnim = 0;
    u.lastShotScatter = false;
    u.airborne = false;
    u.airVel = u.airTime = 0;
    u.vel.set(0, 0, 0);
    u.rig.scale.setScalar(1);
    u.rig.rotation.z = 0;
    setRaidArcherFlip(u, 0);
    u.nockedArrow.visible = true;
    u.emergence = 0;
    u.emergenceKind = null;
    u.aiEvadeCast = u.aiWarningCast = 0;
    u.aiWarningTick = 0;
}

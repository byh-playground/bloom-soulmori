import { SOUL_AI } from './simulation/rules.js';

function freshArcherActions(THREE, dash) {
    return {
        shotCharge: 0,
        shotCount: 0,
        resonanceCharge: 0,
        resonanceStillMs: 0,
        recoilAnim: 0,
        lastShotScatter: false,
        dashCharges: dash.charges,
        dashCooldown: 0,
        dashVisualClock: 0,
        seedClock: 0,
        seedDamage: 0,
        dashRemaining: 0,
        dashDirection: new THREE.Vector3(0, 0, -1),
        lastMove: new THREE.Vector3(0, 0, -1),
        airVel: 0,
        airborne: false,
        airTime: 0,
        landing: 0,
        impactProtection: 0,
    };
}

function freshSoulState(THREE, profile, styleIdx) {
    return {
        reviveRemaining: 0,
        soulRemaining: 0,
        deathClock: 0,
        deathOrigin: null,
        deathTick: -1,
        emergence: 0,
        emergenceDurationMs: 0,
        emergenceKind: null,
        emergenceDirection: new THREE.Vector3(),
        birthOrigin: new THREE.Vector3(),
        emergenceTarget: new THREE.Vector3(),
        emergenceCorrected: false,
        aiEvadeCast: 0,
        aiWarningCast: 0,
        aiWarningTick: 0,
        preferredRange:
            profile.soulRange *
            (SOUL_AI.rangeTargetMinRatio +
                ((styleIdx % 3) / 2) * (SOUL_AI.rangeTargetMaxRatio - SOUL_AI.rangeTargetMinRatio)),
        strafeSign: styleIdx % 2 === 0 ? 1 : -1,
        walkTime: styleIdx * 2.399963,
    };
}

export function createArcherState(
    THREE,
    { isPlayer, isUserSoul, parts, id, participant, specialty, dash, hp, ownerId, styleIdx },
) {
    const profile = participant.profile;
    return {
        isPlayer,
        isUserSoul,
        root: parts.root,
        rig: parts.rig,
        legL: parts.legL,
        legR: parts.legR,
        armL: parts.armL,
        armR: parts.armR,
        bowPivot: parts.bowPivot,
        bowString: parts.bowString,
        nockedArrow: parts.nockedArrow,
        body: parts.body,
        head: parts.head,
        id,
        participant,
        offline: false,
        specialty,
        dash,
        vel: new THREE.Vector3(),
        hp,
        maxHp: hp,
        shieldHp: isUserSoul ? 0 : profile.shield,
        attackRange: isUserSoul ? profile.soulRange : profile.range,
        moveSpeed: isUserSoul ? profile.soulMove : profile.move,
        attackIntervalMs: Math.max(
            1,
            Math.round(1000 / (isUserSoul ? profile.soulRate : profile.rate)),
        ),
        ownerId: ownerId ?? null,
        ...freshArcherActions(THREE, dash),
        ...freshSoulState(THREE, profile, styleIdx),
    };
}

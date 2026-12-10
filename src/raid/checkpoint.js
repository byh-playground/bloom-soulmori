// Gameplay checkpoint: no Three.js meshes, materials, camera or cosmetic RNG.
const UNIT_FIELDS = [
    'hp',
    'maxHp',
    'shieldHp',
    'attackRange',
    'moveSpeed',
    'attackIntervalMs',
    'shotCharge',
    'shotCount',
    'recoilAnim',
    'lastShotScatter',
    'dashCooldown',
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
const UNIT_VECTORS = [
    'vel',
    'dashDirection',
    'lastMove',
    'deathOrigin',
    'emergenceDirection',
    'birthOrigin',
    'emergenceTarget',
];
const UNIT_POSES = [
    'root',
    'rig',
    'legL',
    'legR',
    'armL',
    'armR',
    'bowPivot',
    'bowString',
    'nockedArrow',
];
const BOSS_FIELDS = [
    'hp',
    'maxHp',
    'phase2',
    'hitReaction',
    'state',
    'stateTimer',
    'rangedCooldown',
    'basicCount',
    'specialCount',
    'staggerDamage',
    'staggerCooldown',
    'downTimer',
];
const BOSS_POSES = [
    'root',
    'torso',
    'head',
    'leftLeg',
    'rightLeg',
    'rightArmPivot',
    'drillBit',
    'leftArmPivot',
    'coreMesh',
];

export function capturePose(node) {
    return {
        position: node.position.toArray(),
        rotation: [node.rotation.x, node.rotation.y, node.rotation.z],
        scale: node.scale.toArray(),
        visible: node.visible,
    };
}
export function restorePose(node, pose) {
    node.position.fromArray(pose.position);
    node.rotation.set(...pose.rotation);
    node.scale.fromArray(pose.scale);
    node.visible = pose.visible;
}
function captureFields(target, fields) {
    return Object.fromEntries(fields.map((field) => [field, target[field] ?? null]));
}
function applyFields(target, fields, values) {
    for (const field of fields) target[field] = values[field];
}
function capturePoses(target, fields) {
    return Object.fromEntries(fields.map((field) => [field, capturePose(target[field])]));
}
function applyPoses(target, fields, values) {
    for (const field of fields) restorePose(target[field], values[field]);
}
export function captureUnit(unit) {
    return {
        id: unit.id,
        ownerId: unit.ownerId,
        isPlayer: unit.isPlayer,
        isUserSoul: unit.isUserSoul,
        fields: captureFields(unit, UNIT_FIELDS),
        vectors: Object.fromEntries(UNIT_VECTORS.map((key) => [key, unit[key]?.toArray() ?? null])),
        poses: capturePoses(unit, UNIT_POSES),
    };
}
export function restoreUnit(unit, data, vector) {
    applyFields(unit, UNIT_FIELDS, data.fields);
    for (const key of UNIT_VECTORS) {
        if (data.vectors[key] === null) unit[key] = null;
        else if (unit[key]) unit[key].fromArray(data.vectors[key]);
        else unit[key] = vector(data.vectors[key]);
    }
    applyPoses(unit, UNIT_POSES, data.poses);
}
export function captureBoss(boss) {
    const action = boss.action;
    return {
        fields: captureFields(boss, BOSS_FIELDS),
        poses: capturePoses(boss, BOSS_POSES),
        armor: boss.armorChunks.map((chunk) => chunk.visible),
        action: action && {
            kind: action.kind,
            phase: action.phase,
            clock: action.clock,
            yaw: action.yaw,
            id: action.id,
            rising: action.rising,
            landed: action.landed,
            origin: action.origin.toArray(),
            point: action.point.toArray(),
            hitIds: [...action.hitIds],
            bolt: action.bolt
                ? {
                      start: action.bolt.start.toArray(),
                      end: action.bolt.end.toArray(),
                      pose: capturePose(action.bolt.root),
                  }
                : null,
        },
    };
}
export function restoreBoss(boss, data, vector, createBolt) {
    applyFields(boss, BOSS_FIELDS, data.fields);
    applyPoses(boss, BOSS_POSES, data.poses);
    boss.armorChunks.forEach((chunk, index) => {
        chunk.visible = data.armor[index];
    });
    const action = data.action;
    boss.action = action && {
        ...action,
        origin: vector(action.origin),
        point: vector(action.point),
        hitIds: new Set(action.hitIds),
        bolt: null,
    };
    if (action?.bolt) {
        createBolt(boss.action);
        const bolt = boss.action.bolt;
        bolt.start.fromArray(action.bolt.start);
        bolt.end.fromArray(action.bolt.end);
        restorePose(bolt.root, action.bolt.pose);
    }
}
export function captureArrow(arrow) {
    return {
        shooterId: arrow.shooter.id,
        start: arrow.start.toArray(),
        end: arrow.end.toArray(),
        age: arrow.age,
        flightTime: arrow.flightTime,
        arcHeight: arrow.arcHeight,
        isScatter: arrow.isScatter,
        damage: arrow.damage,
        pose: capturePose(arrow.group),
    };
}
export function captureWisp(wisp) {
    return {
        soulId: wisp.soul.id,
        position: wisp.group.position.toArray(),
        vel: wisp.vel.toArray(),
    };
}

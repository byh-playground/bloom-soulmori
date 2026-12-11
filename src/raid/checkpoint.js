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
    const values = {};
    for (const field of fields) values[field] = target[field] ?? null;
    return values;
}
function applyFields(target, fields, values) {
    for (const field of fields) target[field] = values[field];
}
function capturePoses(target, fields, captureNode) {
    const poses = {};
    for (const field of fields) poses[field] = captureNode(target[field]);
    return poses;
}
function applyPoses(target, fields, values) {
    for (const field of fields) restorePose(target[field], values[field]);
}
export function captureUnit(unit, captureNode = capturePose) {
    const vectors = {};
    for (const key of UNIT_VECTORS) vectors[key] = unit[key]?.toArray() ?? null;
    return {
        id: unit.id,
        ownerId: unit.ownerId,
        isPlayer: unit.isPlayer,
        isUserSoul: unit.isUserSoul,
        fields: captureFields(unit, UNIT_FIELDS),
        vectors,
        poses: capturePoses(unit, UNIT_POSES, captureNode),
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
export function captureBoss(boss, captureNode = capturePose) {
    const action = boss.action;
    return {
        fields: captureFields(boss, BOSS_FIELDS),
        poses: capturePoses(boss, BOSS_POSES, captureNode),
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
                      pose: captureNode(action.bolt.root),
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
export function captureArrow(arrow, captureNode = capturePose) {
    return {
        shooterId: arrow.shooter.id,
        start: arrow.start.toArray(),
        end: arrow.end.toArray(),
        age: arrow.age,
        flightTime: arrow.flightTime,
        arcHeight: arrow.arcHeight,
        isScatter: arrow.isScatter,
        damage: arrow.damage,
        pose: captureNode(arrow.group),
    };
}
export function captureWisp(wisp) {
    return {
        soulId: wisp.soul.id,
        position: wisp.group.position.toArray(),
        vel: wisp.vel.toArray(),
    };
}

const POSE_COMPONENTS = 9;
const CHECKPOINT_HEADER_BYTES = Float64Array.BYTES_PER_ELEMENT;

// The local rollback history stores transforms as doubles. The wire snapshot is still
// the ordinary V1 checkpoint, reconstructed only on restore or confirmed export.
export function createRaidCheckpointCodec(capture) {
    const encoder = new TextEncoder();
    const decoder = new TextDecoder();
    let transforms = new Float64Array(128 * POSE_COMPONENTS);
    let used = 0;

    function packPose({ position, rotation, scale, visible }) {
        const offset = used;
        used += POSE_COMPONENTS;
        if (used > transforms.length) {
            const grown = new Float64Array(transforms.length * 2);
            grown.set(transforms);
            transforms = grown;
        }
        transforms[offset] = position.x;
        transforms[offset + 1] = position.y;
        transforms[offset + 2] = position.z;
        transforms[offset + 3] = rotation.x;
        transforms[offset + 4] = rotation.y;
        transforms[offset + 5] = rotation.z;
        transforms[offset + 6] = scale.x;
        transforms[offset + 7] = scale.y;
        transforms[offset + 8] = scale.z;
        // A signed one-based offset stores visibility with the pose reference.
        return visible ? offset + 1 : -(offset + 1);
    }

    return {
        save() {
            used = 0;
            const metadata = encoder.encode(JSON.stringify(capture(packPose)));
            const dataOffset = CHECKPOINT_HEADER_BYTES + used * Float64Array.BYTES_PER_ELEMENT;
            const bytes = new Uint8Array(dataOffset + metadata.length);
            new DataView(bytes.buffer).setUint32(0, used, true);
            new Float64Array(bytes.buffer, CHECKPOINT_HEADER_BYTES, used).set(
                transforms.subarray(0, used),
            );
            bytes.set(metadata, dataOffset);
            return bytes;
        },
        load(bytes) {
            const used = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(
                0,
                true,
            );
            const dataOffset = CHECKPOINT_HEADER_BYTES + used * Float64Array.BYTES_PER_ELEMENT;
            const checkpoint = JSON.parse(decoder.decode(bytes.subarray(dataOffset)));
            if (used === 0) return checkpoint;

            const transforms = new Float64Array(
                bytes.buffer,
                bytes.byteOffset + CHECKPOINT_HEADER_BYTES,
                used,
            );
            // Match JSON array semantics for negative zero and nonfinite numbers.
            const scalar = (value) => (Number.isFinite(value) ? value + 0 : null);
            const triple = (offset) => [
                scalar(transforms[offset]),
                scalar(transforms[offset + 1]),
                scalar(transforms[offset + 2]),
            ];
            function expandPose(reference) {
                const offset = Math.abs(reference) - 1;
                return {
                    position: triple(offset),
                    rotation: triple(offset + 3),
                    scale: triple(offset + 6),
                    visible: reference > 0,
                };
            }
            function expandPoses(poses, fields) {
                for (const field of fields) poses[field] = expandPose(poses[field]);
            }
            expandPoses(checkpoint.boss.poses, BOSS_POSES);
            const bolt = checkpoint.boss.action?.bolt;
            if (bolt) bolt.pose = expandPose(bolt.pose);
            for (const unit of checkpoint.units) expandPoses(unit.poses, UNIT_POSES);
            for (const arrow of checkpoint.arrows) arrow.pose = expandPose(arrow.pose);
            return checkpoint;
        },
    };
}

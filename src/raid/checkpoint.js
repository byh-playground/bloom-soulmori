import { ByteBuffer } from '../vendor/gamekit/deterministic.js';

// Gameplay checkpoint: no Three.js meshes, materials, camera or cosmetic RNG.
export const RAID_CHECKPOINT_VERSION = 9;
const UNIT_FIELDS = [
    'hp',
    'soulRemaining',
    'maxHp',
    'shieldHp',
    'attackRange',
    'moveSpeed',
    'attackIntervalMs',
    'shotCharge',
    'shotCount',
    'resonanceCharge',
    'resonanceStill',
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
const UNIT_VECTORS = [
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
const BOSS_FIELDS = [
    'hp',
    'maxHp',
    'phase2',
    'hitReaction',
    'state',
    'stateTimer',
    'rangedCooldown',
    'sinceVolley',
    'basicCount',
    'specialCount',
    'patternSeed',
    'staggerDamage',
    'staggerCooldown',
    'downTimer',
];
export const BOSS_POSES = Object.freeze([
    'root',
    'torso',
    'head',
    'leftLeg',
    'rightLeg',
    'rightArmPivot',
    'drillBit',
    'leftArmPivot',
    'coreMesh',
]);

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
export function captureUnit(unit) {
    const vectors = {};
    for (const key of UNIT_VECTORS) vectors[key] = unit[key]?.toArray() ?? null;
    return {
        id: unit.id,
        ownerId: unit.ownerId,
        isPlayer: unit.isPlayer,
        isUserSoul: unit.isUserSoul,
        fields: captureFields(unit, UNIT_FIELDS),
        vectors,
        poses: capturePoses(unit, UNIT_POSES, capturePose),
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
        lastRoll: { ...boss.lastRoll },
        poses: capturePoses(boss, BOSS_POSES, captureNode),
        armor: boss.armorChunks.map((chunk) => chunk.visible),
        action: action && {
            kind: action.kind,
            roll: action.roll ?? 0.5,
            phase: action.phase,
            clock: action.clock,
            yaw: action.yaw,
            id: action.id,
            rising: action.rising,
            landed: action.landed,
            origin: action.origin.toArray(),
            point: action.point.toArray(),
            hitIds: [...action.hitIds],
            secondaryPoint: action.secondaryPoint?.toArray() ?? null,
        },
    };
}
export function restoreBoss(boss, data, vector) {
    applyFields(boss, BOSS_FIELDS, data.fields);
    boss.lastRoll = { ...data.lastRoll };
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
        secondaryPoint: action.secondaryPoint ? vector(action.secondaryPoint) : null,
    };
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
        shot: arrow.shot ?? 0,
        damage: arrow.damage,
        chargeGroup: arrow.chargeGroup ?? null,
        resonanceBoosted: arrow.resonanceBoosted ?? null,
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

export const RAID_CHECKPOINT_CAPTURE = Object.freeze({
    boss: captureBoss,
    unit: captureUnit,
    arrow: captureArrow,
    wisp: captureWisp,
});

const UNIT_FLAGS = new Set(['lastShotScatter', 'airborne', 'emergenceCorrected', 'offline']);
const WORD_BYTES = Float64Array.BYTES_PER_ELEMENT;
const HEADER_BYTES = WORD_BYTES;
const POSE_WORDS = 10;
const MAX_UNIT_WORDS =
    4 + UNIT_FIELDS.length + UNIT_VECTORS.length * 4 + UNIT_POSES.length * POSE_WORDS;
const ARROW_WORDS = 15 + POSE_WORDS;
const WISP_WORDS = 7;
const scalar = (value) => (Number.isFinite(value) ? value + 0 : null);

// Hot history rows use unquantized doubles and offsets. The confirmed wire snapshot
// still expands into the canonical JSON shape.
export function createRaidCheckpointCodec(capture) {
    const encoder = new TextEncoder();
    const decoder = new TextDecoder();
    const bytes = new ByteBuffer();
    const emergenceKinds = [];
    let header;
    let words;
    let used = 0;
    refreshViews();

    function refreshViews() {
        // UTF-8 metadata can grow the buffer to a size that is not a multiple of one word.
        const buffer = bytes.bytes.buffer;
        header = new DataView(buffer);
        words = new Float64Array(
            buffer,
            HEADER_BYTES,
            Math.floor((buffer.byteLength - HEADER_BYTES) / WORD_BYTES),
        );
    }

    function reserve(count) {
        if (used + count > words.length) {
            bytes.length = HEADER_BYTES + used * WORD_BYTES;
            bytes.reserve(count * WORD_BYTES);
            refreshViews();
        }
    }

    function writeVector({ x, y, z }) {
        words[used++] = x;
        words[used++] = y;
        words[used++] = z;
    }

    function writePose({ position, rotation, scale, visible }) {
        writeVector(position);
        writeVector(rotation);
        writeVector(scale);
        words[used++] = visible;
    }

    const packedCapture = {
        boss(boss) {
            return captureBoss(boss, (node) => {
                reserve(POSE_WORDS);
                const offset = used;
                writePose(node);
                return offset;
            });
        },
        unit(unit) {
            reserve(MAX_UNIT_WORDS);
            const offset = used;
            words[used++] = unit.id;
            words[used++] = unit.ownerId ?? NaN;
            words[used++] = unit.isPlayer;
            words[used++] = unit.isUserSoul;
            for (const field of UNIT_FIELDS) {
                const value = unit[field];
                words[used++] =
                    value == null
                        ? NaN
                        : field === 'emergenceKind'
                          ? emergenceKinds.push(value) - 1
                          : value;
            }
            for (const field of UNIT_VECTORS) {
                const vector = unit[field];
                words[used++] = Boolean(vector);
                if (vector) writeVector(vector);
            }
            for (const field of UNIT_POSES) writePose(unit[field]);
            return offset;
        },
        arrow(arrow) {
            reserve(ARROW_WORDS);
            const offset = used;
            words[used++] = arrow.shooter.id;
            writeVector(arrow.start);
            writeVector(arrow.end);
            words[used++] = arrow.age;
            words[used++] = arrow.flightTime;
            words[used++] = arrow.arcHeight;
            words[used++] = arrow.isScatter;
            words[used++] = arrow.shot ?? 0;
            words[used++] = arrow.damage;
            words[used++] = arrow.chargeGroup ?? NaN;
            words[used++] = arrow.resonanceBoosted ?? NaN;
            writePose(arrow.group);
            return offset;
        },
        wisp(wisp) {
            reserve(WISP_WORDS);
            const offset = used;
            words[used++] = wisp.soul.id;
            writeVector(wisp.group.position);
            writeVector(wisp.vel);
            return offset;
        },
    };

    return {
        save() {
            used = 0;
            emergenceKinds.length = 0;
            bytes.reset();
            const metadata = JSON.stringify([capture(packedCapture), emergenceKinds]);
            const dataOffset = HEADER_BYTES + used * WORD_BYTES;
            bytes.length = dataOffset;
            bytes.reserve(metadata.length * 3);
            if (header.buffer !== bytes.bytes.buffer) refreshViews();
            header.setUint32(0, used, true);
            const { written } = encoder.encodeInto(metadata, bytes.bytes.subarray(dataOffset));
            bytes.length = dataOffset + written;
            // StarRollbackReplica copies the view synchronously into its bounded history.
            return bytes.view();
        },
        load(snapshot) {
            const count = new DataView(
                snapshot.buffer,
                snapshot.byteOffset,
                snapshot.byteLength,
            ).getUint32(0, true);
            const dataOffset = HEADER_BYTES + count * WORD_BYTES;
            const [checkpoint, kinds] = JSON.parse(decoder.decode(snapshot.subarray(dataOffset)));
            if (!count) return checkpoint;
            const values = new Float64Array(
                snapshot.buffer,
                snapshot.byteOffset + HEADER_BYTES,
                count,
            );
            let cursor;
            const readScalar = () => scalar(values[cursor++]);
            const readVector = () => [readScalar(), readScalar(), readScalar()];

            function readPose() {
                return {
                    position: readVector(),
                    rotation: readVector(),
                    scale: readVector(),
                    visible: Boolean(values[cursor++]),
                };
            }
            function readBossPose(offset) {
                cursor = offset;
                return readPose();
            }
            for (const field of BOSS_POSES) {
                checkpoint.boss.poses[field] = readBossPose(checkpoint.boss.poses[field]);
            }
            checkpoint.units = checkpoint.units.map((offset) => {
                cursor = offset;
                const unit = {
                    id: readScalar(),
                    ownerId: readScalar(),
                    isPlayer: Boolean(values[cursor++]),
                    isUserSoul: Boolean(values[cursor++]),
                    fields: {},
                    vectors: {},
                    poses: {},
                };
                for (const field of UNIT_FIELDS) {
                    const value = readScalar();
                    unit.fields[field] =
                        value === null || !UNIT_FLAGS.has(field) ? value : Boolean(value);
                    if (field === 'emergenceKind' && value !== null)
                        unit.fields[field] = kinds[value];
                }
                for (const field of UNIT_VECTORS) {
                    unit.vectors[field] = values[cursor++] ? readVector() : null;
                }
                for (const field of UNIT_POSES) unit.poses[field] = readPose();
                return unit;
            });
            checkpoint.arrows = checkpoint.arrows.map((offset) => {
                cursor = offset;
                return {
                    shooterId: readScalar(),
                    start: readVector(),
                    end: readVector(),
                    age: readScalar(),
                    flightTime: readScalar(),
                    arcHeight: readScalar(),
                    isScatter: Boolean(values[cursor++]),
                    shot: readScalar(),
                    damage: readScalar(),
                    chargeGroup: readScalar(),
                    resonanceBoosted: readScalar(),
                    pose: readPose(),
                };
            });
            checkpoint.wisps = checkpoint.wisps.map((offset) => {
                cursor = offset;
                return { soulId: readScalar(), position: readVector(), vel: readVector() };
            });
            return checkpoint;
        },
    };
}

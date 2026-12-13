import { DUNGEON } from './rules.js';
import { RAID_NETWORK_SETTINGS } from './network-settings.js';
import { createCowComponent } from '../vendor/gamekit/deterministic.js';

// Gameplay checkpoint: no Three.js meshes, materials, camera or cosmetic RNG.
export const RAID_CHECKPOINT_VERSION = 13;
const STATS = ['hp', 'maxHp', 'shieldHp', 'attackRange', 'moveSpeed', 'attackIntervalMs'];
const DYNAMIC_FIELDS = [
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
const UNIT_FIELDS = [...STATS, ...DYNAMIC_FIELDS];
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
export function restorePose(node, pose, values) {
    if (values) {
        // Local rollback: the pose is an offset in the immutable numeric stream.
        node.position.set(scalar(values[pose]), scalar(values[pose + 1]), scalar(values[pose + 2]));
        node.rotation.set(
            scalar(values[pose + 3]),
            scalar(values[pose + 4]),
            scalar(values[pose + 5]),
        );
        node.scale.set(
            scalar(values[pose + 6]),
            scalar(values[pose + 7]),
            scalar(values[pose + 8]),
        );
        node.visible = Boolean(values[pose + 9]);
        return;
    }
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
function applyPoses(target, fields, poses, values) {
    for (const field of fields) restorePose(target[field], poses[field], values);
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
export function restoreBoss(boss, data, vector, values) {
    applyFields(boss, BOSS_FIELDS, data.fields);
    boss.lastRoll = { ...data.lastRoll };
    applyPoses(boss, BOSS_POSES, data.poses, values);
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
// Never infer the local representation from network data. Only loadGraph attaches this reader.
export const LOCAL_RAID_READER = Symbol('local raid checkpoint');
const POSE_WORDS = 10;
const MAX_UNIT_WORDS =
    4 + DYNAMIC_FIELDS.length + UNIT_VECTORS.length * 4 + UNIT_POSES.length * POSE_WORDS;
const ARROW_WORDS = 15 + POSE_WORDS;
const WISP_WORDS = 7;
const scalar = (value) => (Number.isFinite(value) ? value + 0 : null);

// 정상 진행에서 만든 그래프를 그대로 승격한다. 살아 있는 배열을 보관하면
// 후속 예측이 과거 상태도 바꾸므로 사용 구간과 COW 핸들을 한 시점에 고정한다.
export function createRaidCheckpointCodec(capture) {
    const encoder = new TextEncoder();
    const decoder = new TextDecoder();
    const stats = createCowComponent({
        capacity: RAID_NETWORK_SETTINGS.capacity * (DUNGEON.maxRevives + 2),
        width: STATS.length,
        blockSize: 8,
    });
    let emergenceKinds;
    let words = new Float64Array(4096);
    let used = 0;
    let slot = 0;

    // 자세·속도는 대부분 매 틱 바뀐다. 연속 배열에 모아 사용한 부분만 한 번 복사한다.
    function reserve(count) {
        if (used + count <= words.length) return;
        const larger = new Float64Array(words.length * 2);
        larger.set(words);
        words = larger;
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
            // 슬롯은 이번 체크포인트의 units 순서다. 삭제·재배열 때도 모든 필드를 비교한다.
            // 쓰기 자체가 블록을 복사하므로 값이 변한 경우에만 set을 호출한다.
            for (let i = 0; i < STATS.length; i++) {
                const value = unit[STATS[i]] ?? NaN;
                if (!Object.is(stats.get(slot, i), value)) stats.set(slot, i, value);
            }
            slot++;
            for (const field of DYNAMIC_FIELDS) {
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

    function saveGraph() {
        used = 0;
        slot = 0;
        emergenceKinds = [];
        const checkpoint = capture(packedCapture);
        return {
            checkpoint: used ? checkpoint : structuredClone(checkpoint),
            kinds: emergenceKinds,
            values: words.slice(0, used),
            stats: stats.snapshot(),
        };
    }

    // Local correction consumes one record at a time. The caller only retains restored scene
    // objects. Export reads the same field order into independent JSON records instead.
    function reader({ values, kinds }, attributes) {
        const local = !attributes;
        let cursor;
        const readScalar = () => scalar(values[cursor++]);
        function readVector(out = []) {
            out[0] = readScalar();
            out[1] = readScalar();
            out[2] = readScalar();
            return out;
        }
        function readPose() {
            return {
                position: readVector(),
                rotation: readVector(),
                scale: readVector(),
                visible: Boolean(values[cursor++]),
            };
        }
        function bossPose(offset) {
            cursor = offset;
            return readPose();
        }
        function unitHeader(offset, out = {}) {
            cursor = offset;
            out.id = readScalar();
            out.ownerId = readScalar();
            out.isPlayer = Boolean(values[cursor++]);
            out.isUserSoul = Boolean(values[cursor++]);
            return out;
        }
        function unitBody(index, fields, vectors, poses, vector) {
            for (let i = 0; i < STATS.length; i++)
                fields[STATS[i]] = scalar(
                    local ? stats.get(index, i) : attributes[index * STATS.length + i],
                );
            for (const field of DYNAMIC_FIELDS) {
                const value = readScalar();
                fields[field] = value === null || !UNIT_FLAGS.has(field) ? value : Boolean(value);
                if (field === 'emergenceKind' && value !== null) fields[field] = kinds[value];
            }
            for (const field of UNIT_VECTORS) {
                if (!values[cursor++]) vectors[field] = null;
                else if (!vector) vectors[field] = readVector();
                else if (vectors[field])
                    vectors[field].set(readScalar(), readScalar(), readScalar());
                else vectors[field] = vector(readVector());
            }
            for (const field of UNIT_POSES) {
                if (vector) {
                    restorePose(poses[field], cursor, values);
                    cursor += POSE_WORDS;
                } else poses[field] = readPose();
            }
        }
        function arrow(offset, out = {}) {
            cursor = offset;
            out.shooterId = readScalar();
            out.start = readVector(out.start);
            out.end = readVector(out.end);
            out.age = readScalar();
            out.flightTime = readScalar();
            out.arcHeight = readScalar();
            out.isScatter = Boolean(values[cursor++]);
            out.shot = readScalar();
            out.damage = readScalar();
            out.chargeGroup = readScalar();
            out.resonanceBoosted = readScalar();
            out.pose = local ? cursor : readPose();
            return out;
        }
        function wisp(offset, out = {}) {
            cursor = offset;
            out.soulId = readScalar();
            out.position = readVector(out.position);
            out.vel = readVector(out.vel);
            return out;
        }
        return { values, unitHeader, unitBody, arrow, wisp, bossPose };
    }

    function expand(graph) {
        const { checkpoint: source, values, stats: handle } = graph;
        if (!values.length) return structuredClone(source);
        // 확정본을 내보내는 동안 현재 예측의 COW 분기와 보관된 오프셋 표를 바꾸지 않는다.
        const checkpoint = { ...source, boss: { ...source.boss, poses: { ...source.boss.poses } } };
        const attributes = stats.copyValues(handle);
        const read = reader(graph, attributes);
        for (const field of BOSS_POSES)
            checkpoint.boss.poses[field] = read.bossPose(checkpoint.boss.poses[field]);
        checkpoint.units = source.units.map((offset, index) => {
            const unit = read.unitHeader(offset);
            unit.fields = {};
            unit.vectors = {};
            unit.poses = {};
            read.unitBody(index, unit.fields, unit.vectors, unit.poses);
            return unit;
        });
        checkpoint.arrows = source.arrows.map((offset) => read.arrow(offset));
        checkpoint.wisps = source.wisps.map((offset) => read.wisp(offset));
        return checkpoint;
    }
    function exportConfirmed(graph) {
        return encoder.encode(JSON.stringify(expand(graph)));
    }
    return {
        saveGraph,
        loadGraph(graph) {
            stats.restore(graph.stats);
            if (!graph.values.length) return structuredClone(graph.checkpoint);
            return { ...graph.checkpoint, [LOCAL_RAID_READER]: reader(graph) };
        },
        estimateGraphBytes({ checkpoint, values }) {
            // 공유 블록까지 전부 계상하고 객체·오프셋·프로필 공간을 별도로 잡는다.
            return (
                values.byteLength +
                stats.byteLength +
                16384 +
                2048 * (checkpoint.players?.length ?? 0) +
                16 * ((checkpoint.units?.length ?? 0) + (checkpoint.arrows?.length ?? 0))
            );
        },
        exportConfirmed,
        save: () => exportConfirmed(saveGraph()),
        load: (bytes) => JSON.parse(decoder.decode(bytes)),
    };
}

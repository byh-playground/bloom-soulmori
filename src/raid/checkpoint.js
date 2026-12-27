import { DUNGEON } from './simulation/rules.js';
import { RAID_NETWORK_SETTINGS } from './network-settings.js';
import { createCowComponent } from '../vendor/gamekit/deterministic.js';
import {
    STATS,
    DYNAMIC_FIELDS,
    UNIT_VECTORS,
    UNIT_POSES,
    CheckpointLayout,
} from './checkpoint-layout.js';
import { PackedRaidWriter, PackedRaidReader } from './checkpoint-words.js';

// Gameplay checkpoint: no Three.js meshes, materials, camera or cosmetic RNG.
export const RAID_CHECKPOINT_VERSION = 16;

export { UNIT_POSES };
const UNIT_FIELDS = [...STATS, ...DYNAMIC_FIELDS];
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

export class RaidCheckpointImage {
    static capturePose(node) {
        return {
            position: node.position.toArray(),
            rotation: [node.rotation.x, node.rotation.y, node.rotation.z],
            scale: node.scale.toArray(),
            visible: node.visible,
        };
    }
    static restorePose(node, pose, values) {
        if (values) {
            // Local rollback: the pose is an offset in the immutable numeric stream.
            node.position.set(
                CheckpointLayout.scalar(values[pose]),
                CheckpointLayout.scalar(values[pose + 1]),
                CheckpointLayout.scalar(values[pose + 2]),
            );
            node.rotation.set(
                CheckpointLayout.scalar(values[pose + 3]),
                CheckpointLayout.scalar(values[pose + 4]),
                CheckpointLayout.scalar(values[pose + 5]),
            );
            node.scale.set(
                CheckpointLayout.scalar(values[pose + 6]),
                CheckpointLayout.scalar(values[pose + 7]),
                CheckpointLayout.scalar(values[pose + 8]),
            );
            node.visible = Boolean(values[pose + 9]);
            return;
        }
        node.position.fromArray(pose.position);
        node.rotation.set(...pose.rotation);
        node.scale.fromArray(pose.scale);
        node.visible = pose.visible;
    }
    static #captureFields(target, fields) {
        const values = {};
        for (const field of fields) values[field] = target[field] ?? null;
        return values;
    }
    static #applyFields(target, fields, values) {
        for (const field of fields) target[field] = values[field];
    }
    static #capturePoses(target, fields, captureNode) {
        const poses = {};
        for (const field of fields) poses[field] = captureNode(target[field]);
        return poses;
    }
    static #applyPoses(target, fields, poses, values) {
        for (const field of fields)
            RaidCheckpointImage.restorePose(target[field], poses[field], values);
    }
    static captureUnit(unit) {
        const vectors = {};
        for (const key of UNIT_VECTORS) vectors[key] = unit[key]?.toArray() ?? null;
        return {
            id: unit.id,
            ownerId: unit.ownerId,
            isPlayer: unit.isPlayer,
            isUserSoul: unit.isUserSoul,
            fields: RaidCheckpointImage.#captureFields(unit, UNIT_FIELDS),
            vectors,
            poses: RaidCheckpointImage.#capturePoses(
                unit,
                UNIT_POSES,
                RaidCheckpointImage.capturePose,
            ),
        };
    }
    static restoreUnit(unit, data, vector) {
        RaidCheckpointImage.#applyFields(unit, UNIT_FIELDS, data.fields);
        for (const key of UNIT_VECTORS) {
            if (data.vectors[key] === null) unit[key] = null;
            else if (unit[key]) unit[key].fromArray(data.vectors[key]);
            else unit[key] = vector(data.vectors[key]);
        }
        RaidCheckpointImage.#applyPoses(unit, UNIT_POSES, data.poses);
    }
    static captureBoss(boss, captureNode = RaidCheckpointImage.capturePose) {
        const action = boss.action;
        return {
            fields: RaidCheckpointImage.#captureFields(boss, BOSS_FIELDS),
            lastRoll: { ...boss.lastRoll },
            poses: RaidCheckpointImage.#capturePoses(boss, BOSS_POSES, captureNode),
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
    static restoreBoss(boss, data, vector, values) {
        RaidCheckpointImage.#applyFields(boss, BOSS_FIELDS, data.fields);
        boss.lastRoll = { ...data.lastRoll };
        RaidCheckpointImage.#applyPoses(boss, BOSS_POSES, data.poses, values);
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
    static captureArrow(arrow) {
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
            pose: RaidCheckpointImage.capturePose(arrow.group),
        };
    }
    static captureWisp(wisp) {
        return {
            soulId: wisp.soul.id,
            position: wisp.group.position.toArray(),
            vel: wisp.vel.toArray(),
        };
    }
}

export const RAID_CHECKPOINT_CAPTURE = Object.freeze({
    boss: RaidCheckpointImage.captureBoss,
    unit: RaidCheckpointImage.captureUnit,
    arrow: RaidCheckpointImage.captureArrow,
    wisp: RaidCheckpointImage.captureWisp,
});

// Never infer the local representation from network data. Only loadGraph attaches this reader.
export const LOCAL_RAID_READER = Symbol('local raid checkpoint');

// 정상 진행에서 만든 그래프를 그대로 승격한다. 살아 있는 배열을 보관하면
// 후속 예측이 과거 상태도 바꾸므로 사용 구간과 COW 핸들을 한 시점에 고정한다.
export class RaidCheckpointCodec {
    #encoder = new TextEncoder();
    #decoder = new TextDecoder();
    #capture;
    #stats = createCowComponent({
        capacity: RAID_NETWORK_SETTINGS.capacity * (DUNGEON.maxRevives + 2),
        width: STATS.length,
        blockSize: 8,
    });
    #writer = new PackedRaidWriter(this.#stats, RaidCheckpointImage.captureBoss);
    constructor(capture) {
        this.#capture = capture;
    }
    #reader(graph, attributes) {
        return new PackedRaidReader(
            graph,
            this.#stats,
            attributes,
            RaidCheckpointImage.restorePose,
        );
    }
    saveGraph() {
        return this.#writer.saveGraph(this.#capture);
    }
    #expand(graph) {
        const { checkpoint: source, values, stats: handle } = graph;
        if (!values.length) return structuredClone(source);
        // 확정본을 내보내는 동안 현재 예측의 COW 분기와 보관된 오프셋 표를 바꾸지 않는다.
        const checkpoint = { ...source, boss: { ...source.boss, poses: { ...source.boss.poses } } };
        const attributes = this.#stats.copyValues(handle);
        const read = this.#reader(graph, attributes);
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
    loadGraph(graph) {
        this.#stats.restore(graph.stats);
        if (!graph.values.length) return structuredClone(graph.checkpoint);
        return { ...graph.checkpoint, [LOCAL_RAID_READER]: this.#reader(graph) };
    }
    estimateGraphBytes({ checkpoint, values }) {
        // 공유 블록까지 전부 계상하고 객체·오프셋·프로필 공간을 별도로 잡는다.
        return (
            values.byteLength +
            this.#stats.byteLength +
            16384 +
            2048 * (checkpoint.players?.length ?? 0) +
            16 * ((checkpoint.units?.length ?? 0) + (checkpoint.arrows?.length ?? 0))
        );
    }

    exportConfirmed(graph) {
        return this.#encoder.encode(JSON.stringify(this.#expand(graph)));
    }
    save() {
        return this.exportConfirmed(this.saveGraph());
    }
    load(bytes) {
        return JSON.parse(this.#decoder.decode(bytes));
    }
}

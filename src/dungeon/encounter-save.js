import { MAX_DUNGEON_MOBS } from './simulation/route.js';
import { ENTRY_SECONDS, ROSTER } from './simulation/mob-rules.js';

export const DUNGEON_BOLT_CAPACITY = 16;
export class DungeonSnapshotSchema {
    static #validVec(v) {
        return Array.isArray(v) && v.length === 3 && v.every(Number.isFinite);
    }
    static #validId(id) {
        return Number.isSafeInteger(id) && id >= 0;
    }
    static #phases = ['enter', 'idle', 'windup', 'rush', 'recover'];

    static validateDungeonSnapshot(data) {
        if (
            !Number.isFinite(data?.clock) ||
            data.clock < 0 ||
            !Array.isArray(data.mobs) ||
            !Array.isArray(data.bolts) ||
            data.bolts.length > DUNGEON_BOLT_CAPACITY
        )
            throw Error('잘못된 던전 상태');
    }
    static validateDungeonLayout(data, lineupSize, boss) {
        if (
            data.mobs.length < Math.min(MAX_DUNGEON_MOBS, lineupSize) ||
            data.mobs.length > lineupSize ||
            data.mobs.filter((saved) => saved?.hp > 0).length > MAX_DUNGEON_MOBS ||
            (boss && data.bolts.length)
        )
            throw Error('잘못된 방 구성');
    }
    static validateDungeonMob(saved, maxHp, id) {
        if (
            !saved ||
            !Number.isInteger(saved.hp) ||
            saved.hp < 0 ||
            saved.hp > maxHp ||
            !DungeonSnapshotSchema.#validVec(saved.position) ||
            !DungeonSnapshotSchema.#validVec(saved.dir) ||
            !DungeonSnapshotSchema.#phases.includes(saved.phase) ||
            !Number.isFinite(saved.age) ||
            saved.age < 0 ||
            (saved.phase === 'enter' && (id < MAX_DUNGEON_MOBS || saved.age >= ENTRY_SECONDS)) ||
            !Number.isFinite(saved.cooldown) ||
            typeof saved.walking !== 'boolean' ||
            !Array.isArray(saved.struck) ||
            saved.struck.length > 256 ||
            !saved.struck.every(DungeonSnapshotSchema.#validId) ||
            (saved.seed &&
                (!DungeonSnapshotSchema.#validId(saved.seed.attackerId) ||
                    !Number.isFinite(saved.seed.amount) ||
                    saved.seed.amount < 0 ||
                    !Number.isFinite(saved.seed.time) ||
                    saved.seed.time < 0))
        )
            throw Error('잘못된 던전 몹 상태');
    }
    static validateDungeonBolt(b) {
        if (
            !DungeonSnapshotSchema.#validVec(b.position) ||
            ![b.x, b.z, b.age, b.damage].every(Number.isFinite) ||
            b.age < 0 ||
            b.damage !== ROSTER.mushroom.damage
        )
            throw Error('잘못된 던전 투사체 상태');
    }
}

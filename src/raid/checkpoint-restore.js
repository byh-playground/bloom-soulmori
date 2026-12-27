import { RAID_CHECKPOINT_VERSION, RaidCheckpointImage } from './checkpoint.js';
import { DUNGEON } from './simulation/rules.js';
import { RAID_NETWORK_SETTINGS } from './network-settings.js';
import { RaidParticipant } from './simulation/participant.js';

export class RaidCheckpointValidation {
    static #validRaidPhase(data, localCorrection, maxTick) {
        const status = data?.raid?.status;
        const allowed = localCorrection
            ? ['playing', 'cleared', 'failed'].includes(status)
            : status === 'playing';
        if (
            !allowed ||
            !Number.isSafeInteger(data.simTick) ||
            data.simTick < 0 ||
            data.simTick > maxTick
        )
            return false;
        const loot = data.raid.lootUntil;
        return loot === null || (Number.isInteger(loot) && loot <= maxTick);
    }

    static #validEntityCounts({ players, units, arrows, wisps }) {
        const capacity = RAID_NETWORK_SETTINGS.capacity;
        return (
            Array.isArray(players) &&
            players.length <= capacity &&
            Array.isArray(units) &&
            units.length <= capacity * (DUNGEON.maxRevives + 2) &&
            Array.isArray(arrows) &&
            arrows.length <= 2048 &&
            Array.isArray(wisps) &&
            wisps.length <= units.length
        );
    }

    static validate(data, dungeon, localCorrection, maxTick) {
        if (
            data?.version !== RAID_CHECKPOINT_VERSION ||
            Boolean(data.dungeon) !== Boolean(dungeon) ||
            !RaidCheckpointValidation.#validRaidPhase(data, localCorrection, maxTick) ||
            !RaidCheckpointValidation.#validEntityCounts(data)
        )
            throw Error('유효하지 않은 전장 상태');
    }
}

export class RaidRestoreActors {
    #oldUnits;
    #projectiles;
    #remnants;
    constructor(population, projectiles, remnants) {
        this.#oldUnits = population.detachUnitsForCheckpoint();
        this.#projectiles = projectiles;
        this.#remnants = remnants;
    }
    detach() {
        const oldUnits = this.#oldUnits;
        const oldArrows = this.#projectiles.detachAll();
        const oldArrowIndices = new Map();
        for (let i = 0; i < oldArrows.length; i++) {
            const { shooter } = oldArrows[i];
            let indices = oldArrowIndices.get(shooter);
            if (!indices) {
                indices = [];
                oldArrowIndices.set(shooter, indices);
            }
            indices.push(i);
        }
        const oldWisps = this.#remnants.detachForCheckpoint();
        return { oldUnits, oldArrows, oldArrowIndices, oldWisps };
    }

    static #reuseBody(unit, entry, player, localId, participant) {
        return (
            unit &&
            (unit === player) === (entry.id === localId) &&
            unit.participant.profile.look === participant.profile.look &&
            unit.isPlayer === entry.isPlayer &&
            unit.isUserSoul === entry.isUserSoul &&
            unit.ownerId === entry.ownerId
        );
    }

    #restoreOrCreateBody(oldUnits, entry, player, localId, participant, createArcher) {
        const unit = oldUnits.get(entry.id);
        if (RaidRestoreActors.#reuseBody(unit, entry, player, localId, participant)) {
            oldUnits.delete(entry.id);
            unit.reuseCheckpointParticipant(participant);
            return unit;
        }
        return createArcher({
            id: entry.id,
            mode: entry.id === localId ? 'predicted' : 'interpolated',
            ownerId: entry.ownerId,
            isPlayer: entry.isPlayer,
            isUserSoul: entry.isUserSoul,
            x: 0,
            z: 0,
            participant,
        });
    }

    restoreBodies({
        data,
        packed,
        oldUnits,
        units,
        players,
        player,
        localPlayerId,
        vector,
        createArcher,
    }) {
        players.clear();
        const participants = new Map(
            data.players.map((entry) => [entry.unitId, RaidParticipant.restore(entry.participant)]),
        );
        const localId = data.players.find((entry) => entry.id === localPlayerId)?.unitId;
        const byId = new Map();
        const header = {};
        for (let index = 0; index < data.units.length; index++) {
            const entry = packed ? packed.unitHeader(data.units[index], header) : data.units[index];
            const participant = participants.get(entry.isPlayer ? entry.id : entry.ownerId);
            if (!participant || byId.has(entry.id)) throw Error('유효하지 않은 영혼 소유권');
            const unit = this.#restoreOrCreateBody(
                oldUnits,
                entry,
                player,
                localId,
                participant,
                createArcher,
            );
            if (packed) packed.unitBody(index, unit, unit, unit, vector);
            else RaidCheckpointImage.restoreUnit(unit, entry, vector);
            units.push(unit);
            byId.set(unit.id, unit);
        }
        for (const entry of data.players) {
            const body = byId.get(entry.unitId);
            if (!body?.isPlayer) throw Error('참가자 본체 없음');
            body.nickname = entry.nickname;
            players.set(entry.id, body);
        }
        return byId;
    }
}

// Numeric checkpoint rows and detached rollback entities remain plain snapshot data.
export class RaidProjectileRestore {
    static #matches(arrow, shooter, saved) {
        return (
            arrow?.shooter === shooter &&
            arrow.isScatter === saved.isScatter &&
            arrow.shot === saved.shot &&
            arrow.damage === saved.damage &&
            arrow.start.x === saved.start[0] &&
            arrow.start.y === saved.start[1] &&
            arrow.start.z === saved.start[2] &&
            arrow.end.x === saved.end[0] &&
            arrow.end.y === saved.end[1] &&
            arrow.end.z === saved.end[2]
        );
    }

    static restore({ records, packed, byId, oldArrows, oldArrowIndices, projectiles, vector }) {
        const arrowRecord = {};
        for (const item of records) {
            const saved = packed ? packed.arrow(item, arrowRecord) : item;
            const shooter = byId.get(saved.shooterId);
            if (!shooter) throw Error('화살 소유자 없음');
            // Find in the old order, only among arrows from the same body.
            const at = oldArrowIndices
                .get(shooter)
                ?.find((index) => RaidProjectileRestore.#matches(oldArrows[index], shooter, saved));
            let arrow;
            if (at !== undefined) {
                arrow = oldArrows[at];
                oldArrows[at] = null;
                projectiles.adopt(arrow);
            } else {
                arrow = projectiles.spawnArrowProjectile(
                    shooter,
                    vector(saved.start),
                    vector(saved.end),
                    saved.isScatter,
                    saved.damage,
                    saved.shot,
                );
            }
            arrow.restoreFlight(saved);
            RaidCheckpointImage.restorePose(arrow.group, saved.pose, packed?.values);
        }
        for (const arrow of oldArrows) {
            if (arrow) projectiles.releaseDetached(arrow);
        }
    }
}

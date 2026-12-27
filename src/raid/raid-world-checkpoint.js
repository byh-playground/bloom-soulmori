import {
    LOCAL_RAID_READER,
    RAID_CHECKPOINT_CAPTURE,
    RAID_CHECKPOINT_VERSION,
    RaidCheckpointImage,
} from './checkpoint.js';
import {
    RaidCheckpointValidation,
    RaidRestoreActors,
    RaidProjectileRestore,
} from './checkpoint-restore.js';

export class RaidWorldCheckpoint {
    #options;
    constructor(options) {
        this.#options = options;
    }
    #restoreGraph(data, retireSoul) {
        const {
            THREE,
            units,
            projectiles,
            remnants,
            players,
            readPlayer,
            readLocalId,
            createArcher,
            setLocalBody,
            replacePlayer,
            placeholder,
            clearEntity,
            dungeon,
            fieldLoot,
            boss,
            syncDungeonBoss,
            combat,
            form,
        } = this.#options;
        const actors = new RaidRestoreActors(this.#options.population, projectiles, remnants);
        const { oldUnits, oldArrows, oldArrowIndices, oldWisps } = actors.detach();
        const vector = (values) => new THREE.Vector3().fromArray(values);
        const packed = data[LOCAL_RAID_READER];
        const byId = actors.restoreBodies({
            data,
            packed,
            oldUnits,
            units,
            players,
            player: readPlayer(),
            localPlayerId: readLocalId(),
            vector,
            createArcher,
        });
        const local = players.get(readLocalId());
        if (local) setLocalBody(local);
        else if (readPlayer().id !== -1) replacePlayer(placeholder());
        for (const old of oldUnits.values()) {
            if (retireSoul && old.isUserSoul) retireSoul(old);
            else clearEntity(old);
        }
        dungeon?.restore(data.dungeon);
        fieldLoot?.restore(data.loot);
        RaidCheckpointImage.restoreBoss(boss, data.boss, vector, packed?.values);
        syncDungeonBoss();
        boss.restoreActionPattern(form, combat);
        RaidProjectileRestore.restore({
            records: data.arrows,
            packed,
            byId,
            oldArrows,
            oldArrowIndices,
            projectiles,
            vector,
        });
        remnants.restoreCheckpoint(data.wisps, packed, byId, oldWisps);
    }

    makeCheckpoint = (format = RAID_CHECKPOINT_CAPTURE) => {
        const {
            clock,
            campaignRng,
            dungeon,
            fieldLoot,
            raid,
            boss,
            players,
            units,
            arrows,
            soulWisps,
        } = this.#options;

        return {
            version: RAID_CHECKPOINT_VERSION,
            simTick: clock.simTick,
            castSequence: clock.castSequence,
            nextUnitId: clock.nextUnitId,
            rng: campaignRng.state,
            dungeon: dungeon?.snapshot() ?? null,
            loot: fieldLoot?.snapshot() ?? null,
            raid: { ...raid },
            boss: format.boss(boss),
            players: [...players].map(([id, body]) => ({
                id,
                unitId: body.id,
                nickname: body.nickname,
                participant: body.participant.snapshot(),
            })),
            units: units.map(format.unit),
            arrows: arrows.map(format.arrow),
            wisps: soulWisps.map(format.wisp),
        };
    };

    loadCheckpoint = (data, retireSoul) => {
        const {
            dungeon,
            limitTicks,
            lootTicks,
            setRestoring,
            clock,
            campaignRng,
            raid,
            recordMotion,
            telegraph,
            sweepWind,
            currentSoulHazard,
            showWarning,
            boss,
            updateRaidHud,
        } = this.#options;
        RaidCheckpointValidation.validate(
            data,
            dungeon,
            Boolean(retireSoul),
            limitTicks + lootTicks,
        );
        setRestoring(true);
        try {
            this.#restoreGraph(data, retireSoul);
            clock.restore(data);
            campaignRng.state = data.rng;
            raid.restore(data.raid);
            recordMotion();
            telegraph.visible = false;
            sweepWind.visible = false;
            if (raid.status === 'playing' && currentSoulHazard()) showWarning(boss.action);
            updateRaidHud?.();
        } finally {
            setRestoring(false);
        }
    };
}

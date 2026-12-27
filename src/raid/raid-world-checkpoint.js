import { time } from './simulation/rules.js';
import { VolleyPattern } from './simulation/volley.js';
import { CastVariation } from './simulation/pattern-variants.js';
import {
    LOCAL_RAID_READER,
    RAID_CHECKPOINT_CAPTURE,
    RAID_CHECKPOINT_VERSION,
    RaidCheckpointImage,
} from './checkpoint.js';
import {
    validateRaidCheckpoint,
    takeRaidActors,
    restoreRaidBodies,
    restoreRaidArrows,
    restoreRaidWisps,
} from './checkpoint-restore.js';

function restoreActionPattern(boss, form, combat) {
    if (boss.action) {
        boss.action.pattern = CastVariation.resolvePattern(
            combat.bossPatterns[boss.action.kind],
            boss.action.roll ?? 0.5,
        );
        if (boss.action.kind === 'BOLT')
            boss.action.volley = VolleyPattern.createVolley(form, boss.action, combat.arenaEdge);
    }
}

function restoreRaidGraph(options, data, retireSoul) {
    const {
        THREE,
        units,
        arrows,
        soulWisps,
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
        spawnArrowProjectile,
        releaseArrow,
        spawnSoulWisp,
        removeWisp,
    } = options;
    const { oldUnits, oldArrows, oldArrowIndices, oldWisps } = takeRaidActors(
        units,
        arrows,
        soulWisps,
    );
    const vector = (values) => new THREE.Vector3().fromArray(values);
    const packed = data[LOCAL_RAID_READER];
    const byId = restoreRaidBodies({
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
    restoreActionPattern(boss, form, combat);
    restoreRaidArrows({
        records: data.arrows,
        packed,
        byId,
        oldArrows,
        oldArrowIndices,
        arrows,
        vector,
        spawn: spawnArrowProjectile,
        release: releaseArrow,
    });
    restoreRaidWisps({
        records: data.wisps,
        packed,
        byId,
        oldWisps,
        wisps: soulWisps,
        spawn: spawnSoulWisp,
        remove: removeWisp,
    });
}

function createCheckpointReader({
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
}) {
    return function makeCheckpoint(format = RAID_CHECKPOINT_CAPTURE) {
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
}

export function createWorldCheckpoint(options) {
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
    } = options;
    function loadCheckpoint(data, retireSoul) {
        validateRaidCheckpoint(data, dungeon, Boolean(retireSoul), limitTicks + lootTicks);
        setRestoring(true);
        try {
            restoreRaidGraph(options, data, retireSoul);
            clock.simTick = data.simTick;
            clock.simTimeMs = time.tickToMs(clock.simTick);
            clock.nextUnitId = data.nextUnitId;
            clock.castSequence = data.castSequence;
            campaignRng.state = data.rng;
            Object.assign(raid, data.raid);
            recordMotion();
            telegraph.visible = false;
            sweepWind.visible = false;
            if (raid.status === 'playing' && currentSoulHazard()) showWarning(boss.action);
            updateRaidHud?.();
        } finally {
            setRestoring(false);
        }
    }

    return { makeCheckpoint: createCheckpointReader(options), loadCheckpoint };
}

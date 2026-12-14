import { time, DT } from './rules.js';
import { applyRaidCommands } from './participant.js';
import { RESONANCE } from './resonance.js';
import { stepRaidArcher, resolveRaidCrowd, advanceMainSouls } from './archer-runtime.js';

export function dungeonArrival(THREE, entry, index) {
    const [x, z] = entry;
    const lateral = (((index + 4) % 9) - 4) * 1.2;
    const inward = 13.8 - (Math.floor(index / 9) % 6) * 1.35;
    return new THREE.Vector3(x * inward - z * lateral, 0, z * inward + x * lateral);
}

export function createDungeonTraversal(
    THREE,
    {
        dungeon,
        players,
        fieldLoot,
        arrows,
        releaseArrow,
        isReplaying,
        resetRaidEffects,
        units,
        setFlip,
        soulWisps,
        syncDungeonBoss,
        spawnComicText,
        boss,
    },
) {
    return function advanceDungeonDoor() {
        if (!dungeon?.active) return;
        const next = dungeon.tryCross(players.values());
        if (!next) return;
        fieldLoot?.nextRoom();
        for (const arrow of arrows.splice(0)) releaseArrow(arrow);
        if (!isReplaying()) resetRaidEffects(false);

        // Carry the shared bodies, souls and rescue anchors, not old room projectiles.
        for (const [i, u] of units.entries()) {
            const destination = dungeonArrival(THREE, next.entry, i);
            const shift = destination.clone().sub(u.root.position);
            for (const anchor of [u.birthOrigin, u.emergenceTarget, u.deathOrigin])
                if (anchor) dungeon.constrain(anchor.add(shift));
            u.root.position.copy(destination);
            u.vel.set(0, 0, 0);
            u.airVel = 0;
            u.dashRemaining = 0;
            u.dashVisualClock = 0;
            u.airborne = false;
            u.rig.rotation.set(0, 0, 0);
            setFlip(u, 0);
        }
        for (const [i, wisp] of soulWisps.entries()) {
            wisp.group.position
                .copy(dungeonArrival(THREE, next.entry, i + units.length))
                .setY(0.75);
            wisp.vel.set(0, 0, 0);
        }
        syncDungeonBoss();
        if (next.boss && !isReplaying())
            spawnComicText(
                boss.root.position.clone().add(new THREE.Vector3(0, 4, 0)),
                '마지막 방 · 보스',
                '#f7de9c',
                '23px',
            );
    };
}
function chargeResonance(players) {
    for (const body of players.values()) {
        const { moveX, moveY } = body.participant;
        body.resonanceStillMs =
            !body.offline &&
            body.hp > 0 &&
            !body.airborne &&
            body.dashRemaining <= 0 &&
            !body.emergenceKind &&
            !moveX &&
            !moveY
                ? Math.min(RESONANCE.stillMs, body.resonanceStillMs + time.stepMs)
                : 0;
    }
}

function moveRaidActors(
    {
        dungeon,
        units,
        hitUnit,
        burstDungeonSeed,
        hitDungeonTrap,
        updateBoss,
        raid,
        archerTick,
        archerCrowd,
    },
    simTick,
) {
    if (dungeon?.active) dungeon.advance(DT, units, hitUnit, burstDungeonSeed, hitDungeonTrap);
    else updateBoss(DT);
    if (raid.status !== 'playing') return false;
    for (const u of units) stepRaidArcher(archerTick, u, DT, simTick);
    resolveRaidCrowd(archerCrowd);
    if (dungeon?.active) for (const u of units) dungeon.constrain(u.root.position);
    return true;
}

function settleEndOfTick(
    { fieldLoot, players, raid, finishRaid, advanceDungeonDoor, limitTicks },
    simTick,
) {
    if (fieldLoot?.drops.length) fieldLoot.collect([...players.values()], simTick);
    if (raid.lootUntil !== null && (!fieldLoot.drops.length || simTick >= raid.lootUntil)) {
        finishRaid('cleared');
        return true;
    }
    advanceDungeonDoor();
    if (raid.status !== 'playing') return true;
    // A killing hit on the last playable tick wins. A late join restores
    // simTick from the shared checkpoint, never a new personal deadline.
    if (simTick >= limitTicks && raid.lootUntil === null) {
        finishRaid('failed', 'timeout');
        return true;
    }
    return false;
}

export function createRaidCombatStep(options) {
    const {
        raid,
        onlineConfig,
        advanceTerminalPresentation,
        clock,
        players,
        startDash,
        getInputDirection,
        fireResonance,
        advanceArrows,
        dungeon,
        advanceSeeds,
        mainSoulRevival,
        advanceSoulRemnants,
        isReplaying,
        advanceEffects,
        updatePresentation,
        updateRaidHud,
    } = options;
    return function simulateRaidTick(commands) {
        if (raid.status !== 'playing') {
            if (!onlineConfig) advanceTerminalPresentation();
            return;
        }
        const simTick = ++clock.simTick;
        const simTimeMs = (clock.simTimeMs = time.tickToMs(simTick));
        applyRaidCommands(
            players,
            commands,
            (body, direction) => startDash(body, getInputDirection(body, direction)),
            fireResonance,
        );
        chargeResonance(players);
        if (!moveRaidActors(options, simTick)) return;
        advanceArrows(DT);
        if (!dungeon?.active) advanceSeeds();
        if (settleEndOfTick(options, simTick)) return;
        advanceMainSouls(mainSoulRevival, simTick);
        advanceSoulRemnants(DT, simTimeMs);
        if (isReplaying()) return;
        advanceEffects(DT);
        updatePresentation(DT);
        updateRaidHud(true);
    };
}

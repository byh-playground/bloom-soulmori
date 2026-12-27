import { time, DT } from './rules.js';
import { applyRaidCommands } from './participant.js';
import { RESONANCE } from './resonance.js';
import { RaidCrowd, RaidSoulRescue } from './archer-runtime.js';

export class DungeonTraversal {
    #three;
    #ports;
    constructor(THREE, ports) {
        this.#three = THREE;
        this.#ports = ports;
    }
    static arrival(THREE, entry, index) {
        const [x, z] = entry;
        const lateral = (((index + 4) % 9) - 4) * 1.2;
        const inward = 13.8 - (Math.floor(index / 9) % 6) * 1.35;
        return new THREE.Vector3(x * inward - z * lateral, 0, z * inward + x * lateral);
    }

    advance() {
        const THREE = this.#three;
        const {
            dungeon,
            players,
            fieldLoot,
            arrows,
            releaseArrow,
            isReplaying,
            resetRaidEffects,
            units,
            soulWisps,
            syncDungeonBoss,
            spawnComicText,
            boss,
        } = this.#ports;
        if (!dungeon?.active) return;
        const next = dungeon.tryCross(players.values());
        if (!next) return;
        fieldLoot?.nextRoom();
        for (const arrow of arrows.splice(0)) releaseArrow(arrow);
        if (!isReplaying()) resetRaidEffects(false);

        // Carry the shared bodies, souls and rescue anchors, not old room projectiles.
        for (const [i, u] of units.entries()) {
            const destination = DungeonTraversal.arrival(THREE, next.entry, i);
            u.enterRoom(destination, dungeon);
        }
        for (const [i, wisp] of soulWisps.entries()) {
            wisp.group.position
                .copy(DungeonTraversal.arrival(THREE, next.entry, i + units.length))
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
    }
}
export class RaidAuthorityStep {
    #ports;
    #crowd;
    #rescue;
    constructor(options) {
        this.#ports = options;
        this.#crowd = new RaidCrowd(options.archerCrowd);
        this.#rescue = new RaidSoulRescue(options.mainSoulRevival);
    }
    #chargeResonance() {
        const players = this.#ports.players;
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

    #moveRaidActors(simTick) {
        const {
            dungeon,
            units,
            hitUnit,
            burstDungeonSeed,
            hitDungeonTrap,
            updateBoss,
            raid,
            archerTick,
        } = this.#ports;
        if (dungeon?.active) dungeon.advance(DT, units, hitUnit, burstDungeonSeed, hitDungeonTrap);
        else updateBoss(DT);
        if (raid.status !== 'playing') return false;
        for (const u of units) u.tick(archerTick, DT, simTick);
        this.#crowd.resolve();
        if (dungeon?.active) for (const u of units) dungeon.constrain(u.root.position);
        return true;
    }

    #settleEndOfTick(simTick) {
        const { fieldLoot, players, raid, finishRaid, advanceDungeonDoor, limitTicks } =
            this.#ports;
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

    advance(commands) {
        const {
            raid,
            clock,
            players,
            startDash,
            getInputDirection,
            fireResonance,
            advanceArrows,
            dungeon,
            advanceSeeds,
            advanceSoulRemnants,
        } = this.#ports;
        if (raid.status !== 'playing') return false;
        const simTick = ++clock.simTick;
        const simTimeMs = (clock.simTimeMs = time.tickToMs(simTick));
        applyRaidCommands(
            players,
            commands,
            (body, direction) => startDash(body, getInputDirection(body, direction)),
            fireResonance,
        );
        this.#chargeResonance();
        if (!this.#moveRaidActors(simTick)) return false;
        advanceArrows(DT);
        if (!dungeon?.active) advanceSeeds();
        if (this.#settleEndOfTick(simTick)) return false;
        this.#rescue.advance(simTick);
        advanceSoulRemnants(DT, simTimeMs);
        return true;
    }
}

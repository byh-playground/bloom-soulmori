import { DUNGEON, time } from './simulation/rules.js';
import { ResonanceRules } from './simulation/resonance.js';

export class RaidHudProjection {
    static hudPlayer(player) {
        const {
            id,
            hp,
            maxHp,
            shieldHp,
            reviveRemaining,
            dashCharges,
            dashCooldown,
            dashRemaining,
            airborne,
            landing,
            lastShotScatter,
            shotCount,
            recoilAnim,
            resonanceCharge,
            dash,
            specialty,
            participant: {
                phase,
                revivesRemaining,
                rescueProgress,
                moveX,
                moveY,
                profile: { soulDurationMs },
            },
        } = player;
        return {
            id,
            hp,
            maxHp,
            shieldHp,
            reviveRemaining,
            dashCharges,
            dashCooldown,
            dashRemaining,
            airborne,
            landing,
            lastShotScatter,
            shotCount,
            recoilAnim,
            resonanceCharge,
            dash: { charges: dash.charges, cooldownMs: dash.cooldownMs },
            specialty: specialty && { every: specialty.every, attack: specialty.attack },
            participant: {
                phase,
                revivesRemaining,
                rescueProgress,
                x: Math.round(moveX * 127 + 128),
                y: Math.round(moveY * 127 + 128),
                profile: { soulDurationMs },
            },
        };
    }
    static hudBoss(boss) {
        const { hp, maxHp, phase2, state, staggerDamage, downTimer, action: a } = boss;
        return {
            hp,
            maxHp,
            phase2,
            state,
            staggerDamage,
            downTimer,
            armor: boss.armorChunks.map((chunk) => chunk.visible),
            action: a && {
                kind: a.kind,
                phase: a.phase,
                rising: a.rising,
                landed: a.landed,
                roll: a.roll,
            },
        };
    }
    static roomHud(world) {
        const { dungeon, fieldLoot } = world.dungeon;
        const { raid } = world.encounter;
        return {
            active: dungeon.active,
            depth: dungeon.depth,
            remaining: dungeon.remaining,
            reserves: dungeon.reserves,
            trap: dungeon.trap,
            status: raid.status,
            lootUntil: raid.lootUntil,
            simTick: world.clock.simTick,
            dropCount: fieldLoot.drops.length,
        };
    }
    static outsideVolley(world, player) {
        const { action } = world.encounter.boss;
        if (action?.kind !== 'BOLT' || !action.volley?.length || player.id < 0 || player.hp <= 0)
            return false;
        const hazard = world.currentSoulHazard(player.root.position);
        return (
            !hazard ||
            world.encounter.planarDistance(player.root.position, hazard.center) > hazard.radius
        );
    }
    static projectRaidWorkerHud(world) {
        const local = world.readLocal();
        const { encounter, units, wisps, players } = world;
        const inRange = Boolean(world.findBowTarget(local));
        let fighters = 0,
            souls = 0,
            activeSouls = 0;
        const targets = [];
        let markedSeeds = 0;
        for (const body of players.values()) {
            if (body.seedDamage > 0) markedSeeds++;
            if (body.offline) continue;
            fighters++;
            if (body !== local && body.hp > 0) targets.push({ id: body.id, name: body.nickname });
        }
        for (const unit of units) {
            if (!unit.isUserSoul || unit.ownerId !== local.id) continue;
            souls++;
            if (unit.hp > 0 && !world.isSoulEmerging(unit)) activeSouls++;
        }
        return {
            boss: RaidHudProjection.hudBoss(encounter.boss),
            room: RaidHudProjection.roomHud(world),
            targets,
            state: {
                player: RaidHudProjection.hudPlayer(local),
                personalWarning: !RaidHudProjection.outsideVolley(world, local),
                animateDashCharge: true,
                remainingMs: Math.max(0, DUNGEON.raidLimitMs - time.tickToMs(world.clock.simTick)),
                fighters,
                souls,
                activeSouls,
                markedSeeds,
                inRange,
                ready: world.canStartDash(local),
                resonanceReady:
                    ResonanceRules.canUseResonance(local) &&
                    (!world.dungeon.dungeon.active || inRange),
                hasRemnants: wisps.some((wisp) => wisp.soul.ownerId === local.id),
            },
        };
    }
}

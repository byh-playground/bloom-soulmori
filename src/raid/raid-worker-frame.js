// The frame mailbox carries only render-time transforms and display state, not rollback records.
import { DUNGEON } from './simulation/rules.js';
import { RAID_NETWORK_SETTINGS } from './network-settings.js';
import { MAX_DUNGEON_MOBS } from '../dungeon/simulation/route.js';
import { DUNGEON_BOLT_CAPACITY } from '../dungeon/encounter-save.js';

const slots =
    7 * RAID_NETWORK_SETTINGS.capacity * (DUNGEON.maxRevives + 2) +
    MAX_DUNGEON_MOBS * 3 +
    DUNGEON_BOLT_CAPACITY +
    2 +
    2 * 8192;
const header = 7;
const stride = 13;
export const RAID_FRAME_BYTES = (header + slots * stride) * 4;
export const RAID_POSE = Object.freeze({
    archer: 1,
    rig: 2,
    projectile: 3,
    soulWisp: 4,
    boss: 5,
    twin: 6,
    dungeonMob: 7,
    dungeonBolt: 8,
    warning: 9,
    archerMotion: 10,
    archerAction: 11,
    projectileMotion: 12,
    dungeonMobMotion: 13,
    archerLife: 14,
    wispMotion: 15,
});

export const LIFE_PHASES = ['alive', 'reviving', 'eliminated'];
export const MOB_PHASES = ['idle', 'enter', 'windup', 'rush', 'recover'];

export class RaidFrameCodec {
    static writePose(ints, floats, at, kind, id, node, value = 0) {
        ints[at] = kind;
        ints[at + 1] = id;
        ints[at + 2] = node.visible ? 1 : 0;
        const { position: p, rotation: r, scale: s } = node;
        floats[at + 3] = p.x;
        floats[at + 4] = p.y;
        floats[at + 5] = p.z;
        floats[at + 6] = r.x;
        floats[at + 7] = r.y;
        floats[at + 8] = r.z;
        floats[at + 9] = s.x;
        floats[at + 10] = s.y;
        floats[at + 11] = s.z;
        floats[at + 12] = value;
    }
    static projectArchers(units, append, appendData) {
        for (const archer of units) {
            append(RAID_POSE.archer, archer.id, archer.root, archer.hp);
            append(RAID_POSE.rig, archer.id, archer.rig);
            appendData(RAID_POSE.archerMotion, archer.id, archer.nockedArrow.visible, [
                archer.legL.rotation.x,
                archer.legR.rotation.x,
                archer.armR.position.z,
                archer.bowPivot.position.z,
                archer.bowString.position.z,
                archer.nockedArrow.position.z,
                archer.dashRemaining,
                archer.dashVisualClock,
                archer.deathTick,
                Number(archer.airborne || !!archer.emergenceKind),
            ]);
            appendData(RAID_POSE.archerAction, archer.id, !archer.offline, [
                archer.dash.durationMs,
                archer.dash.speed,
                archer.dash.height,
                archer.shotCharge,
                archer.attackIntervalMs,
                archer.soulRemaining,
                archer.shotCount,
                archer.recoilAnim,
                Number(archer.lastShotScatter),
                Number(archer.emergenceKind != null),
            ]);
            const { deathOrigin, dashDirection, participant } = archer;
            appendData(RAID_POSE.archerLife, archer.id, Boolean(deathOrigin), [
                LIFE_PHASES.indexOf(participant.phase),
                deathOrigin?.x ?? 0,
                deathOrigin?.y ?? 0,
                deathOrigin?.z ?? 0,
                participant.rescueProgress,
                participant.profile.soulDurationMs,
                dashDirection.x,
                dashDirection.z,
                archer.reviveRemaining,
            ]);
        }
    }
    static writeRaidWorkerFrame(bytes, world, { epoch, tick, confirmedTick }) {
        const ints = new Uint32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
        const floats = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
        let count = 0;
        function append(kind, id, node, value) {
            if (count >= slots) throw Error('Raid presentation exceeds frame capacity');
            RaidFrameCodec.writePose(
                ints,
                floats,
                header + count++ * stride,
                kind,
                id,
                node,
                value,
            );
        }
        function appendData(kind, id, visible, data) {
            if (count >= slots) throw Error('Raid presentation exceeds frame capacity');
            const at = header + count++ * stride;
            ints[at] = kind;
            ints[at + 1] = id;
            ints[at + 2] = Number(visible);
            floats.set(data, at + 3);
        }
        const {
            encounter: { boss, twin },
            dungeon: { dungeon },
        } = world;
        RaidFrameCodec.projectArchers(world.units, append, appendData);
        for (const arrow of world.arrows) {
            append(RAID_POSE.projectile, arrow.order, arrow.group, arrow.age);
            appendData(RAID_POSE.projectileMotion, arrow.order, arrow.isScatter, [
                arrow.start.x,
                arrow.start.y,
                arrow.start.z,
                arrow.end.x,
                arrow.end.y,
                arrow.end.z,
                arrow.flightTime,
                arrow.arcHeight,
                arrow.shot,
                arrow.shooter.id,
            ]);
        }
        for (const wisp of world.wisps) {
            append(RAID_POSE.soulWisp, wisp.soul.id, wisp.group);
            appendData(RAID_POSE.wispMotion, wisp.soul.id, true, [
                wisp.core.rotation.x,
                wisp.core.rotation.y,
                wisp.core.position.y,
                wisp.halo.rotation.y,
                wisp.halo.position.y,
            ]);
        }
        append(RAID_POSE.boss, 0, boss.root, boss.hp);
        if (twin) append(RAID_POSE.twin, 0, twin.root);
        dungeon.visitFrame(
            (mob, clock) => {
                append(RAID_POSE.dungeonMob, mob.id, mob.root, mob.hp);
                appendData(RAID_POSE.dungeonMobMotion, mob.id, Boolean(mob.walking), [
                    MOB_PHASES.indexOf(mob.phase),
                    mob.age,
                    clock,
                    mob.flight?.age ?? -1,
                ]);
                if (mob.warn.visible) append(RAID_POSE.warning, mob.id, mob.warn);
            },
            (bolt, id) => append(RAID_POSE.dungeonBolt, id, bolt.mesh),
        );
        ints[0] = epoch;
        ints[1] = tick;
        ints[2] = confirmedTick;
        ints[3] = dungeon.roomKey;
        ints[4] = count;
        ints[5] = dungeon.remaining;
        ints[6] = dungeon.reserves;
    }
    static visitRaidWorkerFrame(bytes, expectedEpoch, visit, begin) {
        const ints = new Uint32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
        const count = ints[4];
        if (ints[0] !== expectedEpoch || count > slots) return null;
        const floats = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
        begin?.();
        // Poses are ephemeral; consumers must apply or copy them inside this call.
        for (let i = 0; i < count; i++) {
            const at = header + i * stride;
            visit(ints[at], ints[at + 1], ints[at + 2] === 1, floats.subarray(at + 3, at + stride));
        }
        return {
            tick: ints[1],
            confirmedTick: ints[2],
            roomKey: ints[3],
            remaining: ints[5],
            reserves: ints[6],
        };
    }
}

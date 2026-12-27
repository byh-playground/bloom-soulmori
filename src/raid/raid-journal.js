import { hashBytes, DETERMINISTIC_MATH_VERSION } from '../vendor/gamekit/deterministic.js';
import { VERSION } from '../version.js';
import {
    RAID_COMBAT_TPS,
    RAID_LIMIT_MS,
    RAID_LOOT_GRACE_MS,
    RAID_NETWORK_SETTINGS,
} from './network-settings.js';
import { validateRaidLoadout } from '../progression/model.js';

export const MAX_TICKS =
    Math.ceil(((RAID_LIMIT_MS + RAID_LOOT_GRACE_MS) * RAID_COMBAT_TPS) / 1000) + 1;
export const SIMULATION_VERSION =
    RAID_NETWORK_SETTINGS.protocol + '-math-' + DETERMINISTIC_MATH_VERSION;
export const CHECK_EVERY = RAID_COMBAT_TPS * 5;
const encoder = new TextEncoder();

// 채팅·좌석·이름·장비 인스턴스 ID를 보관하지 않는다. 전투 수치만 전달한다.
function member(event, slot) {
    const data = { type: event.type, slot: slot(event.playerId) };
    if (event.type === 'join') {
        const { loadout, look, freshLoot } = event.meta;
        data.profile = { ...validateRaidLoadout(loadout, look), freshLoot: freshLoot === true };
    }
    return data;
}

export function raidDigest({ clock, encounter, units, dungeon, arrows, wisps, rng }) {
    const { raid, boss } = encounter;
    const point = ({ x, y, z }) => [x, y, z];
    const values = [
        clock.simTick,
        clock.castSequence,
        clock.nextUnitId,
        rng.state,
        raid.status,
        raid.reason,
        raid.lootUntil,
        dungeon.dungeon.snapshot(),
        dungeon.fieldLoot.snapshot(),
        [
            boss.state,
            boss.stateTimer,
            boss.hp,
            boss.phase2,
            boss.patternSeed,
            boss.basicCount,
            boss.specialCount,
            point(boss.root.position),
        ],
        units.map((u) => [
            u.id,
            u.ownerId,
            u.hp,
            u.shield,
            u.dashCharges,
            u.dashRemaining,
            u.offline === true,
            point(u.root.position),
            point(u.vel),
            u.isPlayer ? u.participant.snapshot() : null,
        ]),
        arrows.map((a) => [a.shooter.id, a.age, point(a.group.position)]),
        wisps.map((w) => [w.soul.id, point(w.group.position)]),
    ];
    return hashBytes(encoder.encode(JSON.stringify(values)));
}

// 한 명령은 tick(2), 익명 좌석(1), 이동과 동작(3)으로 저장한다.
function inputStream(mode) {
    const slots = new Map();
    const solo = mode === 'solo';
    let packets = new Uint8Array(6144);
    let used = 0;
    let lastHeld = -1;
    function slot(id) {
        if (!slots.has(id)) slots.set(id, slots.size);
        if (slots.size > 256) throw Error('replay seat limit');
        return slots.get(id);
    }
    function append(tick, commands) {
        for (const { playerId, payload } of commands) {
            const [x, y, action] = payload;
            if (solo && !action) {
                const held = x * 256 + y;
                if (lastHeld === held) continue;
                lastHeld = held;
            }
            if (used === packets.length) {
                if (used >= 6 * 360000) throw Error('replay input limit');
                const next = new Uint8Array(packets.length * 2);
                next.set(packets);
                packets = next;
            }
            packets[used++] = tick & 255;
            packets[used++] = tick >>> 8;
            packets[used++] = slot(playerId);
            packets[used++] = x;
            packets[used++] = y;
            packets[used++] = action;
        }
    }
    return { append, slot, bytes: () => packets.slice(0, used) };
}

function seal(
    { matchId, mode, seed, launchSeed, launchProfile, freshLoot, dungeonTier },
    ticks,
    outcome,
    memberships,
    inputs,
    checks,
) {
    return {
        matchId,
        mode,
        seed,
        summary: { outcome, ticks },
        payload: {
            version: VERSION,
            simulationVersion: SIMULATION_VERSION,
            math: DETERMINISTIC_MATH_VERSION,
            tickRate: RAID_COMBAT_TPS,
            mode,
            launchSeed,
            dungeonTier,
            seed,
            launchProfile,
            freshLoot: freshLoot === true,
            tick: ticks,
            memberships,
            inputs,
            checks,
            truncated: false,
        },
    };
}

export function createRaidJournal(initial) {
    const memberships = [];
    const pending = new Map();
    const checks = [];
    const { append, slot, bytes } = inputStream(initial.mode);
    let confirmed = 0;
    let failed = false;
    return {
        observe(tick, commands, membership, world) {
            if (failed || tick < confirmed) return;
            try {
                if (tick >= MAX_TICKS) throw Error('tick limit');
                const { raid } = world.encounter;
                const terminal = raid.status === 'cleared' || raid.status === 'failed';
                const hash = (tick + 1) % CHECK_EVERY === 0 || terminal ? raidDigest(world) : null;
                // 예측 틱은 재실행 때 교체된다. 확정선보다 앞선 입력만 원본으로 옮긴다.
                pending.set(tick, {
                    commands: commands.map(({ playerId, payload }) => ({
                        playerId,
                        payload: payload.slice(),
                    })),
                    membership: membership.map((event) => member(event, slot)),
                    hash,
                    terminal,
                    status: raid.status,
                });
            } catch {
                failed = true;
            }
        },
        rewind(tick) {
            for (const index of pending.keys()) if (index >= tick) pending.delete(index);
        },
        confirm(boundary) {
            if (failed) return { truncated: true };
            try {
                while (confirmed < boundary) {
                    const row = pending.get(confirmed);
                    if (!row) throw Error('gap');
                    pending.delete(confirmed);
                    if (row.membership.length) memberships.push([confirmed, row.membership]);
                    append(confirmed, row.commands);
                    confirmed++;
                    if (row.hash !== null) checks.push([confirmed, row.hash]);
                    if (row.terminal) {
                        failed = true;
                        return seal(initial, confirmed, row.status, memberships, bytes(), checks);
                    }
                }
                return null;
            } catch {
                failed = true;
                return { truncated: true };
            }
        },
    };
}

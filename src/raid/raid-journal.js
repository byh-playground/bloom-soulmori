import { hashBytes, DETERMINISTIC_MATH_VERSION } from '../vendor/gamekit/deterministic.js';
import { VERSION } from '../version.js';
import {
    RAID_COMBAT_TPS,
    RAID_LIMIT_MS,
    RAID_LOOT_GRACE_MS,
    RAID_NETWORK_SETTINGS,
} from './network-settings.js';
import { RaidLoadout } from '../progression/model.js';

export const MAX_TICKS =
    Math.ceil(((RAID_LIMIT_MS + RAID_LOOT_GRACE_MS) * RAID_COMBAT_TPS) / 1000) + 1;
export const SIMULATION_VERSION =
    RAID_NETWORK_SETTINGS.protocol + '-math-' + DETERMINISTIC_MATH_VERSION;
export const CHECK_EVERY = RAID_COMBAT_TPS * 5;
const encoder = new TextEncoder();

// 한 명령은 tick(2), 익명 좌석(1), 이동과 동작(3)으로 저장한다.
class ReplayInputStream {
    #slots = new Map();
    #solo;
    #packets = new Uint8Array(6144);
    #used = 0;
    #lastHeld = -1;
    constructor(mode) {
        this.#solo = mode === 'solo';
    }
    slot(id) {
        if (!this.#slots.has(id)) this.#slots.set(id, this.#slots.size);
        if (this.#slots.size > 256) throw Error('replay seat limit');
        return this.#slots.get(id);
    }
    append(tick, commands) {
        for (const { playerId, payload } of commands) {
            const [x, y, action] = payload;
            if (this.#solo && !action) {
                const held = x * 256 + y;
                if (this.#lastHeld === held) continue;
                this.#lastHeld = held;
            }
            if (this.#used === this.#packets.length) {
                if (this.#used >= 6 * 360000) throw Error('replay input limit');
                const next = new Uint8Array(this.#packets.length * 2);
                next.set(this.#packets);
                this.#packets = next;
            }
            this.#packets[this.#used++] = tick & 255;
            this.#packets[this.#used++] = tick >>> 8;
            this.#packets[this.#used++] = this.slot(playerId);
            this.#packets[this.#used++] = x;
            this.#packets[this.#used++] = y;
            this.#packets[this.#used++] = action;
        }
    }
    bytes() {
        return this.#packets.slice(0, this.#used);
    }
}

export class RaidJournal {
    #initial;
    #memberships = [];
    #pending = new Map();
    #checks = [];
    #inputs;
    #confirmed = 0;
    #failed = false;
    constructor(initial) {
        this.#initial = initial;
        this.#inputs = new ReplayInputStream(initial.mode);
    }
    // 채팅·좌석·이름·장비 인스턴스 ID를 보관하지 않는다. 전투 수치만 전달한다.
    #member(event) {
        const data = { type: event.type, slot: this.#inputs.slot(event.playerId) };
        if (event.type === 'join') {
            const { loadout, look, freshLoot } = event.meta;
            data.profile = {
                ...RaidLoadout.validateRaidLoadout(loadout, look),
                freshLoot: freshLoot === true,
            };
        }
        return data;
    }

    static digest({ clock, encounter, units, dungeon, arrows, wisps, rng }) {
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

    static #seal(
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

    observe(tick, commands, membership, world) {
        if (this.#failed || tick < this.#confirmed) return;
        try {
            if (tick >= MAX_TICKS) throw Error('tick limit');
            const { raid } = world.encounter;
            const terminal = raid.status === 'cleared' || raid.status === 'failed';
            const hash =
                (tick + 1) % CHECK_EVERY === 0 || terminal ? RaidJournal.digest(world) : null;
            // 예측 틱은 재실행 때 교체된다. 확정선보다 앞선 입력만 원본으로 옮긴다.
            this.#pending.set(tick, {
                commands: commands.map(({ playerId, payload }) => ({
                    playerId,
                    payload: payload.slice(),
                })),
                membership: membership.map((event) => this.#member(event)),
                hash,
                terminal,
                status: raid.status,
            });
        } catch {
            this.#failed = true;
        }
    }
    rewind(tick) {
        for (const index of this.#pending.keys()) if (index >= tick) this.#pending.delete(index);
    }
    confirm(boundary) {
        if (this.#failed) return { truncated: true };
        try {
            while (this.#confirmed < boundary) {
                const row = this.#pending.get(this.#confirmed);
                if (!row) throw Error('gap');
                this.#pending.delete(this.#confirmed);
                if (row.membership.length)
                    this.#memberships.push([this.#confirmed, row.membership]);
                this.#inputs.append(this.#confirmed, row.commands);
                this.#confirmed++;
                if (row.hash !== null) this.#checks.push([this.#confirmed, row.hash]);
                if (row.terminal) {
                    this.#failed = true;
                    return RaidJournal.#seal(
                        this.#initial,
                        this.#confirmed,
                        row.status,
                        this.#memberships,
                        this.#inputs.bytes(),
                        this.#checks,
                    );
                }
            }
            return null;
        } catch {
            this.#failed = true;
            return { truncated: true };
        }
    }
}

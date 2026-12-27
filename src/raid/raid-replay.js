import { VERSION } from '../version.js';
import { DETERMINISTIC_MATH_VERSION } from '../vendor/gamekit/deterministic.js';
import { RAID_COMBAT_TPS, RAID_NETWORK_SETTINGS } from './network-settings.js';
import { createRaidHeadlessWorld } from './raid-headless-world.js';
import { RaidJournal, CHECK_EVERY, MAX_TICKS, SIMULATION_VERSION } from './raid-journal.js';

class ReplayRecordFormat {
    static #check(ok) {
        if (!ok) throw Error('format');
    }
    static #actions = ['이동', '회피', '공명'];
    static #changes = { join: '참가', offline: '연결 끊김', online: '재접속', leave: '퇴장' };
    static seat(index) {
        return 'p' + index;
    }

    static #movement(x, y) {
        if (x === 128 && y === 128) return '정지';
        return '이동 (' + (x - 128) + ', ' + (y - 128) + ')';
    }

    static #decodeRoster(r, solo, membership, add) {
        const members = new Set();
        for (const [tick, list] of r.memberships) {
            ReplayRecordFormat.#check(
                !solo &&
                    !membership.has(tick) &&
                    Number.isSafeInteger(tick) &&
                    tick >= 0 &&
                    tick < r.tick,
            );
            membership.set(
                tick,
                list.map(({ type, slot, profile }) => {
                    ReplayRecordFormat.#check(
                        Object.hasOwn(ReplayRecordFormat.#changes, type) &&
                            Number.isInteger(slot) &&
                            slot >= 0 &&
                            slot < 256,
                    );
                    if (type === 'join') {
                        ReplayRecordFormat.#check(
                            !members.has(slot) &&
                                members.size < RAID_NETWORK_SETTINGS.capacity &&
                                profile,
                        );
                        members.add(slot);
                    } else {
                        ReplayRecordFormat.#check(members.has(slot));
                        if (type === 'leave') {
                            members.delete(slot);
                        }
                    }
                    add(tick, slot, ReplayRecordFormat.#changes[type]);
                    return { type, playerId: ReplayRecordFormat.seat(slot), tick, profile };
                }),
            );
        }
    }

    static decode({ build, mode, replay: r }) {
        ReplayRecordFormat.#check(
            build === VERSION &&
                r.version === VERSION &&
                r.math === DETERMINISTIC_MATH_VERSION &&
                r.simulationVersion === SIMULATION_VERSION,
        );
        ReplayRecordFormat.#check(
            (mode === 'solo' || mode === 'online') &&
                r.mode === mode &&
                r.tickRate === RAID_COMBAT_TPS,
        );
        ReplayRecordFormat.#check(
            Number.isSafeInteger(r.tick) && r.tick > 0 && r.tick <= MAX_TICKS && !r.truncated,
        );
        ReplayRecordFormat.#check(
            Array.isArray(r.checks) && r.checks.length === Math.ceil(r.tick / CHECK_EVERY),
        );
        ReplayRecordFormat.#check(
            Number.isSafeInteger(r.launchSeed) &&
                Number.isSafeInteger(r.seed) &&
                Number.isSafeInteger(r.dungeonTier) &&
                r.dungeonTier >= 1,
        );
        const solo = mode === 'solo';
        const membership = new Map();
        const events = [];
        const inputs = r.inputs;
        const held = new Map();
        const add = (tick, slot, label, action = true) => {
            events.push({
                time: tick / RAID_COMBAT_TPS,
                tick,
                action,
                label: 'P' + (slot + 1) + ' · ' + label,
            });
        };
        ReplayRecordFormat.#decodeRoster(r, solo, membership, add);
        ReplayRecordFormat.#check(
            inputs instanceof Uint8Array && !(inputs.length % 6) && inputs.length <= 6 * 524288,
        );
        let last = 0;
        for (let i = 0; i < inputs.length; i += 6) {
            const t = inputs[i] + 256 * inputs[i + 1],
                slot = inputs[i + 2],
                x = inputs[i + 3],
                y = inputs[i + 4],
                edge = inputs[i + 5];
            ReplayRecordFormat.#check(
                t >= last &&
                    t < r.tick &&
                    edge < ReplayRecordFormat.#actions.length &&
                    (!solo || slot === 0),
            );
            last = t;
            if (edge) add(t, slot, ReplayRecordFormat.#actions[edge]);
            else if (held.get(slot) !== x * 256 + y) {
                held.set(slot, x * 256 + y);
                if (events.length < 120000) add(t, slot, ReplayRecordFormat.#movement(x, y), false);
            }
        }
        if (!events.length) add(0, 0, '시작');
        events.sort((a, b) => a.tick - b.tick);
        return { membership, events, inputs, solo };
    }
}
class ReplayInputCursor {
    #offset = 0;
    #inputs;
    #solo;
    constructor(inputs, solo) {
        this.#inputs = inputs;
        this.#solo = solo;
    }

    read(tick) {
        const commands = [];
        while (
            this.#offset < this.#inputs.length &&
            this.#inputs[this.#offset] + 256 * this.#inputs[this.#offset + 1] === tick
        ) {
            commands.push({
                playerId: this.#solo
                    ? 'local'
                    : ReplayRecordFormat.seat(this.#inputs[this.#offset + 2]),
                payload: this.#inputs.subarray(this.#offset + 3, this.#offset + 6),
            });
            this.#offset += 6;
        }

        return commands;
    }
}

const stride = 4;
const colors = [
    '#64ffd2',
    '#8cb2ff',
    '#ff926b',
    '#ff4e71',
    '#e9f4ff',
    '#ffbb5a',
    '#f7d572',
    '#bbb2ff',
];
const sizes = [7, 4, 6, 17, 2, 4, 4, 3];
export class ReplayFrame {
    static pose(world, tick) {
        const {
            dungeon: { dungeon, fieldLoot },
            encounter: { boss, raid },
        } = world;
        const points = [];
        function add(kind, position) {
            points.push(kind, position.x, position.z);
        }
        dungeon.visitFrame(
            (m) => add(2, m.root.position),
            (b) => add(5, b.mesh.position),
        );
        if (!dungeon.active) add(3, boss.root.position);
        for (const d of fieldLoot.drops) add(6, d);
        for (const u of world.units) if (!u.isPlayer && u.hp > 0) add(1, u.root.position);
        for (const [id, body] of world.players) {
            if (body.hp > 0)
                add(-(id === 'local' ? 1 : Number(id.slice(1)) + 1), body.root.position);
        }
        for (const a of world.arrows) add(4, a.group.position);
        for (const w of world.wisps) add(7, w.group.position);
        return {
            tick,
            depth: dungeon.depth,
            trap: dungeon.trap,
            remaining: dungeon.remaining,
            boss: dungeon.active ? null : boss.hp / boss.maxHp,
            status: raid.status,
            points: Float32Array.from(points),
        };
    }

    static #drawBoard(ctx) {
        ctx.setTransform(2, 0, 0, 2, 0, 0);
        ctx.fillStyle = '#10192e';
        ctx.fillRect(0, 0, 680, 410);
        ctx.fillStyle = '#1d2b47';
        ctx.fillRect(28, 30, 350, 350);
        ctx.strokeStyle = '#344568';
        ctx.lineWidth = 1;
        for (let i = 0; i <= 10; i++) {
            const x = 28 + i * 35,
                z = 30 + i * 35;
            ctx.beginPath();
            ctx.moveTo(x, 30);
            ctx.lineTo(x, 380);
            ctx.moveTo(28, z);
            ctx.lineTo(378, z);
            ctx.stroke();
        }
    }

    static draw(canvas, scene, seconds) {
        const ctx = canvas.getContext('2d');
        const { frames, tier, mode } = scene;
        const frame =
            seconds >= frames.at(-1).tick / RAID_COMBAT_TPS
                ? frames.at(-1)
                : frames[
                      Math.min(frames.length - 1, Math.floor((seconds * RAID_COMBAT_TPS) / stride))
                  ];
        ReplayFrame.#drawBoard(ctx);
        const p = frame.points;
        for (let i = 0; i < p.length; i += 3) {
            const kind = Math.max(0, p[i]);
            ctx.fillStyle = colors[kind];
            ctx.beginPath();
            ctx.arc(203 + p[i + 1] * 10, 205 + p[i + 2] * 10, sizes[kind], 0, Math.PI * 2);
            ctx.fill();
            if (p[i] < 0) {
                ctx.fillStyle = 'white';
                ctx.font = 'bold 12px system-ui';
                ctx.fillText('P' + -p[i], 211 + p[i + 1] * 10, 198 + p[i + 2] * 10);
            }
        }
        ctx.fillStyle = '#a8bcdf';
        ctx.font = 'bold 14px system-ui';
        ctx.fillText(
            '소울모리  /  ' + (mode === 'solo' ? '솔로' : '멀티') + '  /  ' + tier + '단계',
            406,
            65,
        );
        ctx.fillStyle = 'white';
        ctx.font = 'bold 23px system-ui';
        ctx.fillText(
            frame.depth +
                '번 방 · ' +
                (frame.trap ? '함정' : frame.boss !== null ? '보스' : '전투'),
            406,
            106,
        );
        ctx.font = '16px system-ui';
        ctx.fillStyle = '#ffd6a0';
        ctx.fillText(
            frame.boss !== null
                ? '보스 체력 ' + Math.round(100 * frame.boss) + '%'
                : '남은 적 ' + frame.remaining + '명',
            406,
            145,
        );
        for (const [j, kind] of [0, 1, 2, 3, 6].entries()) {
            ctx.fillStyle = colors[kind];
            ctx.fillRect(407, 179 + j * 28, 10, 10);
            ctx.fillStyle = '#d5e1fb';
            ctx.fillText(['궁수', '영혼', '적', '보스', '전리품'][j], 430, 190 + j * 28);
        }
        ctx.fillStyle = '#94eece';
        ctx.font = 'bold 16px system-ui';
        ctx.fillText(
            { playing: '진행 중', cleared: '정복', failed: '종료' }[frame.status] +
                ' · ' +
                frame.tick +
                '틱',
            406,
            359,
        );
    }
}
export class RecordedRaid {
    #cache = new WeakMap();
    timeline(record) {
        const parsed = ReplayRecordFormat.decode(record);
        this.#cache.set(record, parsed);
        return {
            seconds: record.replay.tick / RAID_COMBAT_TPS,
            events: parsed.events,
            truncated: false,
        };
    }

    static #verify(world, r, step) {
        if (step % CHECK_EVERY === 0 || step === r.tick) {
            const [at, hash] = r.checks[Math.ceil(step / CHECK_EVERY) - 1];
            if (at !== step || RaidJournal.digest(world) !== hash) throw Error('hash');
        }
        if (step < r.tick && world.encounter.raid.status !== 'playing') throw Error('hash');
    }

    simulate(record) {
        const { membership, inputs, solo } =
            this.#cache.get(record) ?? ReplayRecordFormat.decode(record);
        const r = record.replay;
        const world = createRaidHeadlessWorld(r, { playback: true });
        world.bindConnection({ connection: { confirmedBacklog: 0 } });
        if (!solo) {
            world.welcome(ReplayRecordFormat.seat(0));
            world.prime({ seed: r.seed, tick: 0 });
        }
        const cursor = new ReplayInputCursor(inputs, solo);
        const frames = [];
        for (let tick = 0; tick < r.tick; tick++) {
            const commands = cursor.read(tick);
            if (solo) world.soloTick(commands);
            else
                world.tick(commands, {
                    tick,
                    membership: membership.get(tick) ?? [],
                    resimulating: true,
                });
            const step = tick + 1;
            RecordedRaid.#verify(world, r, step);
            if (tick % stride === 0 || step === r.tick) frames.push(ReplayFrame.pose(world, tick));
        }
        if (!['failed', 'cleared'].includes(world.encounter.raid.status)) throw Error('hash');
        return { frames, tier: r.dungeonTier, mode: r.mode };
    }
}

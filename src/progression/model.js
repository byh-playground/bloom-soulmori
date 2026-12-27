import { deterministicMath } from '../vendor/gamekit/deterministic.js';
import { SeededPRNG } from '../vendor/gamekit/deterministic.js';
import { isPrivateRaidChannel } from '../raid/relay/raid-transport-route.js';
import { RAID_COMPATIBILITY } from '../raid/network-settings.js';
import { normalizeLook } from './looks.js';

import {
    SLOT,
    RARITY,
    BASE,
    LOOT,
    FUSION_SHARE,
    fusionSlots,
    STAT,
    DEFINITIONS,
    POOL,
} from './equipment-catalog.js';

const cap = (v, a, b) => Math.max(a, Math.min(b, v));
const DROP = Object.keys(DEFINITIONS).filter((id) => DEFINITIONS[id].starter === undefined);
function rollFieldDefinition(rng) {
    return DROP[rng.nextInt(DROP.length)];
}
export function fieldLootSlot(rollSeed) {
    return DEFINITIONS[rollFieldDefinition(new SeededPRNG(rollSeed))].slot;
}
const scaleTier = (tier) => deterministicMath.pow(LOOT.scale, tier - 1);
const tierInfo = (tier) => ({
    tier,
    scale: scaleTier(tier),
    hp: Math.round(BASE.bossHp * scaleTier(tier)),
    damage: Math.round(BASE.bossDamage * scaleTier(tier)),
    armor: Math.round(20 * (scaleTier(tier) - 1)),
    attackMin: Math.round(20 * scaleTier(tier)),
    attackMax: Math.round(30 * scaleTier(tier)),
});
function rollRange(rng, lo, hi, q) {
    const a = Math.ceil(lo * q - 1e-7),
        b = Math.floor(hi * q + 1e-7);
    if (b < a) throw Error('유효한 수치 범위가 없습니다.');
    return (a + rng.nextInt(b - a + 1)) / q;
}
function rollStat(rng, id, tier, range) {
    const s = STAT[id],
        f = s.growth === 'scale' ? scaleTier(tier) : 1 + (tier - 1) * 0.1;
    let [a, b] = range || [s.min, s.max];
    if (range && id === 'power') {
        a = Math.round(a * f);
        b = Math.round(b * f);
        return rollRange(rng, a, b, 1);
    }
    return rollRange(rng, Math.min(s.limit, a * f), Math.min(s.limit, b * f), s.q);
}
function makeItem(profile, defId, tier, rarity, values) {
    return {
        id: `i${profile.nextId++}`,
        defId,
        tier,
        rarity,
        fusions: 0,
        stats: Object.fromEntries(
            Object.entries(values).map(([id, v]) => [id, { original: v, current: v }]),
        ),
    };
}
function rollItem(profile, rng, tier, defId, rarity) {
    const def = DEFINITIONS[defId],
        values = { [def.base]: rollStat(rng, def.base, tier, def.baseRange) },
        pool = POOL[def.slot].filter((id) => id !== def.base);
    for (let i = 0; i < rarity; i++) {
        const id = pool.splice(rng.nextInt(pool.length), 1)[0];
        values[id] = rollStat(rng, id, tier);
    }
    return makeItem(profile, defId, tier, rarity, values);
}
function defaultProfile(seed) {
    return {
        look: normalizeLook(),
        nextId: 1,
        nextRun: 1,
        seed: seed >>> 0,
        items: [],
        equipped: Object.fromEntries(Object.keys(SLOT).map((slot) => [slot, null])),
        clears: Array(LOOT.tiers).fill(0),
        run: null,
        lastResult: null,
    };
}
function itemOf(p, id) {
    return p.items.find((i) => i.id === id);
}
function equipped(p, id) {
    return typeof id === 'string' && Object.values(p.equipped).includes(id);
}
function profileAssertion(x, msg) {
    if (!x) throw Error(msg || '저장 데이터 형식 오류');
}

function naturalNumber(x) {
    return Number.isSafeInteger(x) && x >= 0;
}

function validateProfile(p) {
    const ok = profileAssertion;
    const nat = naturalNumber;
    ok(
        p &&
            nat(p.nextId) &&
            p.nextId >= 1 &&
            nat(p.nextRun) &&
            p.nextRun >= 1 &&
            nat(p.seed) &&
            p.seed <= 0xffffffff &&
            Array.isArray(p.items) &&
            p.equipped &&
            Array.isArray(p.clears) &&
            p.clears.length === LOOT.tiers &&
            p.clears.every(nat),
    );
    const ids = new Set();
    for (const i of p.items) {
        const d = DEFINITIONS[i.defId];
        ok(
            d &&
                /^i[1-9]\d*$/.test(i.id) &&
                Number(i.id.slice(1)) < p.nextId &&
                !ids.has(i.id) &&
                nat(i.tier) &&
                i.tier >= 1 &&
                i.tier <= LOOT.tiers &&
                nat(i.rarity) &&
                i.rarity < RARITY.length &&
                i.stats &&
                Object.hasOwn(i.stats, d.base),
        );
        ids.add(i.id);
        const { max, used } = fusionSlots(i);
        ok(nat(used) && used <= max);
        // Old saves have no counter and retain all former upgrades. New stats
        // obtained via fusion keep an original value of zero.
        const originalOptions = Object.entries(i.stats).filter(
            ([key, value]) => key === d.base || value?.original > 0,
        );
        ok(originalOptions.length === i.rarity + 1);
        if (used === 0) ok(Object.keys(i.stats).length === i.rarity + 1);
        for (const [k, v] of Object.entries(i.stats)) {
            const s = STAT[k];
            ok(
                s &&
                    POOL[d.slot].includes(k) &&
                    Number.isFinite(v.original) &&
                    Number.isFinite(v.current) &&
                    v.original >= 0 &&
                    v.current >= v.original - 1e-8 &&
                    v.current <= s.limit + 1e-8 &&
                    Math.abs(v.original * s.q - Math.round(v.original * s.q)) < 1e-6,
            );
        }
    }
    ok(Object.keys(p.equipped).length === Object.keys(SLOT).length);
    for (const slot of Object.keys(SLOT)) {
        const id = p.equipped[slot];
        ok(id === null || DEFINITIONS[itemOf(p, id)?.defId]?.slot === slot);
    }
    if (p.run !== null) validatePendingRun(p);
    if (p.lastResult !== null) validateLastResult(p);
}

function validatePendingRun(p) {
    const ok = profileAssertion;
    const nat = naturalNumber;
    ok(
        p.run &&
            nat(p.run.id) &&
            p.run.id < p.nextRun &&
            nat(p.run.tier) &&
            p.run.tier >= 1 &&
            p.run.tier <= LOOT.tiers &&
            nat(p.run.seed) &&
            p.run.seed <= 0xffffffff &&
            p.run.loadout &&
            typeof p.run.loadout === 'object' &&
            Object.keys(p.run.loadout).length === Object.keys(SLOT).length &&
            (p.run.mode === undefined || ['local', 'online'].includes(p.run.mode)),
    );
    if (p.run.privateChannel !== undefined)
        ok(p.run.mode === 'online' && isPrivateRaidChannel(p.run.privateChannel, p.run.tier));
    for (const k of Object.keys(SLOT)) {
        ok(
            JSON.stringify(p.run.loadout[k]) === JSON.stringify(itemOf(p, p.equipped[k]) ?? null),
            '진행 중 장비가 변경됨',
        );
    }
}

function validateLastResult(p) {
    const ok = profileAssertion;
    const nat = naturalNumber;
    ok(
        p.lastResult &&
            nat(p.lastResult.id) &&
            p.lastResult.id < p.nextRun &&
            ['cleared', 'failed', 'abandoned'].includes(p.lastResult.status) &&
            nat(p.lastResult.tier) &&
            p.lastResult.tier >= 1 &&
            p.lastResult.tier <= LOOT.tiers &&
            Array.isArray(p.lastResult.items) &&
            p.lastResult.items.every((id) => typeof id === 'string'),
    );
}
function getLoadout(p) {
    return Object.fromEntries(
        Object.keys(SLOT).map((k) => [k, structuredClone(itemOf(p, p.equipped[k]) ?? null)]),
    );
}
function requireMenu(p) {
    if (p.run) throw Error('진행 중인 던전을 먼저 종료해 주세요.');
}
function equipItem(p, id) {
    requireMenu(p);
    const i = itemOf(p, id);
    if (!i) throw Error('장비가 없습니다.');
    p.equipped[DEFINITIONS[i.defId].slot] = i.id;
}
function previewFusion(main, donor) {
    if (
        !main ||
        !donor ||
        main.id === donor.id ||
        DEFINITIONS[main.defId].slot !== DEFINITIONS[donor.defId].slot
    )
        return [];

    return Object.entries(donor.stats).flatMap(([id, material]) => {
        const from = main.stats[id]?.current ?? 0;
        const donorValue = material.current;
        const raw = from + donorValue * FUSION_SHARE;
        const to = Math.min(STAT[id].limit, raw);
        return to > from ? [{ id, from, to, donor: donorValue, capped: to < raw }] : [];
    });
}
function fuseItem(p, mainId, donorId) {
    requireMenu(p);
    const main = itemOf(p, mainId);
    const donor = itemOf(p, donorId);
    if (!main || !donor || equipped(p, donorId))
        throw Error('장착 중이거나 없는 장비는 소비할 수 없습니다.');
    if (!fusionSlots(main).remaining) throw Error('합성 한도를 다 사용했어요.');
    const rows = previewFusion(main, donor);
    if (!rows.length) throw Error('추가할 수 있는 스탯이 없습니다.');
    main.fusions = fusionSlots(main).used + 1;
    for (const { id, to } of rows) {
        main.stats[id] ??= { original: 0, current: 0 };
        main.stats[id].current = to;
    }
    p.items = p.items.filter((item) => item.id !== donorId);
    return rows;
}
function getStageProgress(p) {
    const firstUncleared = p.clears.findIndex((count) => count === 0);
    const completed = firstUncleared === -1;
    const nextTier = completed ? LOOT.tiers : firstUncleared + 1;
    return { nextTier, completed };
}
function beginProgressionRun(p, requestedTier, mode, previous) {
    const { nextTier } = getStageProgress(p);
    if (requestedTier > nextTier) throw Error('앞선 스테이지를 먼저 정복해 주세요.');
    return beginRun(p, requestedTier ?? nextTier, mode, previous);
}
function beginRun(p, tier, mode = 'local', { id, channel, privateChannel } = {}) {
    if (!['local', 'online'].includes(mode)) throw Error('잘못된 실행 환경');
    if (!Number.isInteger(tier) || tier < 1 || tier > LOOT.tiers) throw Error('잘못된 던전 단계');
    if (
        privateChannel !== undefined &&
        (mode !== 'online' || !isPrivateRaidChannel(privateChannel, tier))
    )
        throw Error('잘못된 파티 전용 채널');
    if (p.run?.privateChannel) throw Error('진행 중인 파티 도전을 먼저 종료해 주세요.');
    if (id === undefined) requireMenu(p);
    else if (p.run?.id !== id) throw Error('도전이 변경됐어요. 메인에서 다시 시작해 주세요.');
    const rng = new SeededPRNG(p.seed);
    const seed = rng.nextUint32();
    p.seed = rng.state;
    p.run = {
        freshLoot: !p.firstFieldRoom,
        id: p.nextRun++,
        tier,
        seed,
        loadout: getLoadout(p),
        look: normalizeLook(p.look),
        mode,
    };
    if (mode === 'online') {
        p.run.version = RAID_COMPATIBILITY.version;
        if (privateChannel) p.run.privateChannel = privateChannel;
        else if (channel) p.run.previousChannel = channel;
    }
    return p.run;
}
// Confirmed physical pickups, not kills, are eligible for settlement.
function collectFieldLoot(p, id, details = {}) {
    if (p.run?.id !== id) return false;
    const run = p.run;
    let changed = false;
    if (details.firstRoom === true && !p.firstFieldRoom) {
        p.firstFieldRoom = true;
        changed = true;
    }
    const receipts = details.receipts ?? [];
    if (!Array.isArray(receipts) || receipts.length > 57) throw Error('잘못된 루팅 기록');
    for (const { key, rarity, rollSeed } of receipts) {
        if (
            !Number.isInteger(key) ||
            key < 32 ||
            key > 223 ||
            !Number.isInteger(rarity) ||
            rarity < 0 ||
            rarity >= RARITY.length ||
            !Number.isInteger(rollSeed) ||
            rollSeed < 0 ||
            rollSeed > 0xffffffff
        )
            throw Error('잘못된 루팅 기록');
        run.loot ??= {};
        if (Object.hasOwn(run.loot, key)) continue;
        const rng = new SeededPRNG(rollSeed);
        const item = rollItem(p, rng, run.tier, rollFieldDefinition(rng), rarity);
        p.items.push(item);
        run.loot[key] = item.id;
        changed = true;
    }
    return changed;
}
function settleRun(p, id, status, details = {}) {
    if (!['cleared', 'failed', 'abandoned'].includes(status)) throw Error('결과 오류');
    if (!p.run || p.run.id !== id) return null;
    collectFieldLoot(p, id, details);
    const run = p.run;
    const rewards = Object.values(run.loot ?? {});
    if (status === 'cleared') p.clears[run.tier - 1]++;
    p.lastResult = {
        id,
        tier: run.tier,
        status,
        items: rewards,
        damage: cap(Math.round(Number(details.damage) || 0), 0, 100),
        souls: cap(Math.round(Number(details.souls) || 0), 0, 6),
    };
    p.run = null;
    return p.lastResult;
}
export function validateRaidLoadout(loadout, look) {
    const slots = Object.keys(SLOT);
    if (
        !loadout ||
        Object.keys(loadout).length !== slots.length ||
        slots.some(
            (slot) =>
                !Object.hasOwn(loadout, slot) ||
                (loadout[slot] !== null &&
                    (typeof loadout[slot]?.id !== 'string' ||
                        !/^i[1-9]\d*$/.test(loadout[slot].id))),
        )
    )
        throw Error('잘못된 레이드 장비');
    const items = slots.map((slot) => loadout[slot]).filter((item) => item !== null);
    const nextId = Math.max(0, ...items.map((item) => Number(item.id.slice(1)))) + 1;
    const equipped = Object.fromEntries(slots.map((slot) => [slot, loadout[slot]?.id ?? null]));
    validateProfile({
        items,
        nextId,
        equipped,
        nextRun: 1,
        seed: 1,
        clears: Array(LOOT.tiers).fill(0),
        run: null,
        lastResult: null,
    });
    return computeProfile(loadout, look);
}
function computeProfile(loadout, look) {
    const sum = Object.fromEntries(Object.keys(STAT).map((k) => [k, 0]));
    for (const i of Object.values(loadout)) {
        if (i === null) continue;
        const d = DEFINITIONS[i.defId];
        for (const [k, v] of Object.entries(i.stats)) sum[k] += v.current;
        for (const [k, v] of Object.entries(d.fixed)) sum[k] += v;
    }
    const s = (k) => Math.min(sum[k], STAT[k].limit);
    const rate = cap(BASE.rate + s('rate'), BASE.rate, 4);
    return Object.freeze({
        look: normalizeLook(look),
        power: sum.power + (loadout.weapon ? 0 : BASE.power),
        hp: Math.round((BASE.hp + s('hp')) * 10) / 10,
        crit: s('crit'),
        critMult: 1.5 + s('critMult'),
        pen: s('pen'),
        penRatio: s('penRatio'),
        armor: s('armor'),
        reduction: s('reduction'),
        shield: s('shield'),
        regen: s('regen'),
        regenRatio: s('regenRatio'),
        steal: s('steal'),
        move: BASE.move + s('move'),
        soulMove: Math.min(13, BASE.move + s('move') + s('soulMove')),
        rate,
        soulRate: Math.min(4, rate + s('soulRate')),
        range: BASE.range + s('range'),
        soulRange: Math.min(25, BASE.range + s('range') + s('soulRange')),
        projectileSpeed: s('projectileSpeed'),
        scatter: Math.min(15, BASE.scatter + Math.round(sum.scatter)),
        dashDistance: BASE.dashDistance + s('dash'),
        dashCooldown: Math.round(BASE.dashCooldown / (1 + s('haste') / 100)),
        pickup: BASE.pickup + s('pickup'),
        soulDurationMs: BASE.soulDurationMs,
        soulDamage: 1 + s('soulPower'),
    });
}
function mitigatedDamage(raw, armor, reduction = 0, pen = 0, penRatio = 0) {
    const effective = Math.max(0, armor * (1 - penRatio) - pen);
    return Math.max(
        1,
        Math.round(((raw * LOOT.armorScale) / (LOOT.armorScale + effective)) * (1 - reduction)),
    );
}
export {
    SLOT,
    RARITY,
    BASE,
    LOOT,
    STAT,
    DEFINITIONS,
    scaleTier,
    tierInfo,
    defaultProfile,
    itemOf,
    equipped,
    validateProfile,
    getLoadout,
    equipItem,
    previewFusion,
    fuseItem,
    fusionSlots,
    getStageProgress,
    beginProgressionRun,
    beginRun,
    settleRun,
    collectFieldLoot,
    computeProfile,
    mitigatedDamage,
    cap,
};

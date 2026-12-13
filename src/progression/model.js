import { SeededPRNG } from '../vendor/gamekit/deterministic.js';
import { RAID_COMPATIBILITY } from '../raid/network-settings.js';
import { normalizeLook } from './looks.js';

const SLOT = Object.freeze({
    weapon: '무기',
    head: '머리',
    armor: '갑옷',
    boots: '신발',
    accessory: '장신구',
    soul: '영혼석',
});
const RARITY = Object.freeze([
    { name: '일반', color: '#b9c4c3' },
    { name: '고급', color: '#87d69c' },
    { name: '희귀', color: '#81b9f6' },
    { name: '영웅', color: '#c3a1fc' },
    { name: '전설', color: '#f2cf77' },
]);
const BASE = Object.freeze({
    hp: 100,
    power: 22,
    move: 9,
    rate: 2,
    range: 17.5,
    dashMs: 280,
    dashDistance: 20.5 * 0.28,
    dashCooldown: 1050,
    pickup: 2.1,
    soulDurationMs: 10_000,
    scatter: 7,
    bossHp: 16000,
    bossDamage: 80,
});
const LOOT = Object.freeze({ tiers: 6, scale: 1.5, count: 1, armorScale: 100 });
const FUSION_LIMITS = Object.freeze([5, 6, 7, 8, 9]);
const FUSION_SHARE = 0.5;

function fusionSlots(item) {
    const max = FUSION_LIMITS[item.rarity];
    const used = item.fusions ?? 0;
    return { max, used, remaining: Math.max(0, max - used) };
}
const cap = (v, a, b) => Math.max(a, Math.min(b, v));
// Values are equipment contributions; fixed effects are separate, not inheritable.
// Unit denominator q=10 for tenths, 1000 for stored ratios, 1 for integer counts.
function stat(path, name, min, max, q, limit, kind = 'number', growth = 'limited', scope = 'both') {
    return Object.freeze({ path, name, min, max, q, limit, kind, growth, scope });
}
const STAT = Object.freeze({
    power: stat('attack.power', '공격력', 4, 9, 10, 10000, 'number', 'scale'),
    crit: stat('attack.crit.chanceRatio', '치명타 확률', 0.02, 0.07, 1000, 0.6, 'pp'),
    critMult: stat('attack.crit.totalMultiplier', '치명타 총배율', 0.05, 0.2, 1000, 1.5, 'mult'),
    pen: stat('attack.armorPen.flat', '고정 방어 관통', 4, 10, 10, 10000, 'number', 'scale'),
    penRatio: stat('attack.armorPen.ratio', '비율 방어 관통', 0.03, 0.1, 1000, 0.7, 'pp'),
    hp: stat('health.maxHp', '최대 체력', 8, 20, 10, 10000, 'number', 'scale', 'body'),
    armor: stat('defense.armor', '방어력', 5, 15, 10, 10000, 'number', 'scale', 'body'),
    reduction: stat(
        'defense.damageReduction.ratio',
        '피해 감소',
        0.02,
        0.06,
        1000,
        0.4,
        'pp',
        'limited',
        'body',
    ),
    shield: stat('shield.capacityHp', '보호막', 5, 15, 10, 10000, 'number', 'scale', 'body'),
    regen: stat(
        'health.regen.flatHpPerSec',
        '초당 체력 재생',
        0.5,
        1.5,
        10,
        100,
        'number',
        'scale',
        'body',
    ),
    regenRatio: stat(
        'health.regen.maxHpRatioPerSec',
        '비례 체력 재생/초',
        0.002,
        0.008,
        1000,
        0.03,
        'pp',
        'limited',
        'body',
    ),
    steal: stat('recovery.lifeSteal.ratio', '흡혈', 0.01, 0.04, 1000, 0.2, 'pp', 'limited', 'body'),
    move: stat('movement.speedUnitsPerSec', '이동 속도', 0.2, 0.6, 10, 3),
    dash: stat('dash.distanceUnits', '대시 거리', 0.2, 0.7, 10, 3),
    haste: stat('ability.cooldown.haste', '대시 가속', 3, 10, 10, 100),
    rate: stat('attack.ratePerSec', '초당 공격 횟수', 0.1, 0.3, 100, 2),
    range: stat('attack.rangeUnits', '공격 사거리', 0.3, 1, 10, 5),
    projectileSpeed: stat('projectile.speedUnitsPerSec', '화살 속도', 1, 3, 10, 15),
    scatter: stat('projectile.count', '영혼 확산 사격 추가 화살', 1, 2, 1, 4, 'count'),
    pickup: stat(
        'pickup.radiusUnits',
        '영혼 회수 반경',
        0.2,
        0.7,
        10,
        4,
        'number',
        'limited',
        'body',
    ),
    soulPower: stat(
        'damage.modifiers',
        '영혼 피해 보정',
        0.03,
        0.1,
        1000,
        0.6,
        'pp',
        'limited',
        'soul',
    ),
    soulMove: stat(
        'movement.speedUnitsPerSec',
        '영혼 이동 속도',
        0.2,
        0.6,
        10,
        2,
        'number',
        'limited',
        'soul',
    ),
    soulRate: stat(
        'attack.ratePerSec',
        '영혼 초당 공격 횟수',
        0.1,
        0.25,
        100,
        1,
        'number',
        'limited',
        'soul',
    ),
    soulRange: stat(
        'attack.rangeUnits',
        '영혼 공격 사거리',
        0.3,
        1,
        10,
        3,
        'number',
        'limited',
        'soul',
    ),
});
const DEFINITIONS = Object.freeze({
    starterBow: {
        slot: 'weapon',
        name: '수련용 활',
        base: 'power',
        starter: BASE.power,
        effect: '5번째 공격에서 화살 7발 발사',
        fixed: {},
        bow: true,
    },
    starterHead: {
        slot: 'head',
        name: '수련용 두건',
        base: 'hp',
        starter: 0,
        effect: '기본 장비',
        fixed: {},
    },
    starterArmor: {
        slot: 'armor',
        name: '수련용 갑옷',
        base: 'armor',
        starter: 0,
        effect: '기본 장비',
        fixed: {},
    },
    starterBoots: {
        slot: 'boots',
        name: '수련용 신발',
        base: 'move',
        starter: 0,
        effect: '기본 장비',
        fixed: {},
    },
    starterAccessory: {
        slot: 'accessory',
        name: '수련용 장신구',
        base: 'crit',
        starter: 0,
        effect: '기본 장비',
        fixed: {},
    },
    starterSoul: {
        slot: 'soul',
        name: '수련용 영혼석',
        base: 'pickup',
        starter: 0,
        effect: '기본 장비',
        fixed: {},
    },
    stormBow: {
        slot: 'weapon',
        name: '폭풍의 활',
        base: 'power',
        baseRange: [20, 30],
        effect: '5번째 공격의 화살 +4발',
        fixed: { scatter: 4 },
        bow: true,
    },
    windBow: {
        slot: 'weapon',
        name: '바람의 활',
        base: 'power',
        baseRange: [20, 30],
        effect: '공격 사거리 +1',
        fixed: { range: 1 },
        bow: true,
    },
    skyHood: {
        slot: 'head',
        name: '천공의 두건',
        base: 'hp',
        effect: '최대 체력 +5',
        fixed: { hp: 5 },
    },
    colossusArmor: {
        slot: 'armor',
        name: '거수의 갑주',
        base: 'armor',
        effect: '방어력 +5',
        fixed: { armor: 5 },
    },
    windBoots: {
        slot: 'boots',
        name: '바람걸음 신발',
        base: 'move',
        effect: '대시 가속 +5',
        fixed: { haste: 5 },
    },
    skyRing: {
        slot: 'accessory',
        name: '천공의 반지',
        base: 'crit',
        effect: '치명타 확률 +2%p',
        fixed: { crit: 0.02 },
    },
    soulStone: {
        slot: 'soul',
        name: '공명의 영혼석',
        base: 'pickup',
        effect: '영혼 회수 반경 +0.3',
        fixed: { pickup: 0.3 },
    },
});
const POOL = Object.freeze({
    weapon: [
        'power',
        'crit',
        'critMult',
        'pen',
        'penRatio',
        'steal',
        'rate',
        'range',
        'projectileSpeed',
        'scatter',
    ],
    head: ['hp', 'crit', 'critMult', 'armor', 'shield'],
    armor: ['armor', 'hp', 'reduction', 'shield', 'regen', 'regenRatio'],
    boots: ['move', 'armor', 'dash', 'haste', 'pickup'],
    accessory: [
        'crit',
        'critMult',
        'power',
        'pen',
        'penRatio',
        'regen',
        'regenRatio',
        'steal',
        'haste',
        'rate',
        'pickup',
    ],
    soul: ['pickup', 'soulPower', 'soulMove', 'soulRate', 'soulRange'],
});
const DROP = Object.keys(DEFINITIONS).filter((id) => DEFINITIONS[id].starter === undefined);
function rollFieldDefinition(rng) {
    return DROP[rng.nextInt(DROP.length)];
}
export function fieldLootSlot(rollSeed) {
    return DEFINITIONS[rollFieldDefinition(new SeededPRNG(rollSeed))].slot;
}
const scaleTier = (tier) => LOOT.scale ** (tier - 1);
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
function validateProfile(p) {
    const ok = (x, msg) => {
            if (!x) throw Error(msg || '저장 데이터 형식 오류');
        },
        nat = (x) => Number.isSafeInteger(x) && x >= 0;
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
    if (p.run !== null) {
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
        for (const k of Object.keys(SLOT)) {
            ok(
                JSON.stringify(p.run.loadout[k]) ===
                    JSON.stringify(itemOf(p, p.equipped[k]) ?? null),
                '진행 중 장비가 변경됨',
            );
        }
    }
    if (p.lastResult !== null) {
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
function beginRun(p, tier, mode = 'local', { id, channel } = {}) {
    if (!['local', 'online'].includes(mode)) throw Error('잘못된 실행 환경');
    if (!Number.isInteger(tier) || tier < 1 || tier > LOOT.tiers) throw Error('잘못된 던전 단계');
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
        if (channel) p.run.previousChannel = channel;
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
function formatStat(id, v, plus = true) {
    const s = STAT[id];
    const n = s.kind === 'pp' || s.kind === 'mult' ? v * 100 : v;
    const digits = s.kind === 'pp' || s.kind === 'mult' ? 3 : 4;
    return `${plus ? '+' : ''}${Number(n.toFixed(digits))}${s.kind === 'pp' || s.kind === 'mult' ? '%p' : ''}`;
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
    formatStat,
    cap,
};

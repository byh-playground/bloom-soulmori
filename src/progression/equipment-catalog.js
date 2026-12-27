// Static equipment definitions and fusion budgets; rolled items belong to the profile.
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

export class EquipmentFusion {
    static fusionSlots(item) {
        const max = FUSION_LIMITS[item.rarity];
        const used = item.fusions ?? 0;
        return { max, used, remaining: Math.max(0, max - used) };
    }
    static previewFusion(main, donor) {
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
}

// Values are equipment contributions; fixed effects are separate, not inheritable.
// Unit denominator q=10 for tenths, 1000 for stored ratios, 1 for integer counts.
class EquipmentStatCatalog {
    static #stat(
        path,
        name,
        min,
        max,
        q,
        limit,
        kind = 'number',
        growth = 'limited',
        scope = 'both',
    ) {
        return Object.freeze({ path, name, min, max, q, limit, kind, growth, scope });
    }
    static definitions = Object.freeze({
        power: EquipmentStatCatalog.#stat(
            'attack.power',
            '공격력',
            4,
            9,
            10,
            10000,
            'number',
            'scale',
        ),
        crit: EquipmentStatCatalog.#stat(
            'attack.crit.chanceRatio',
            '치명타 확률',
            0.02,
            0.07,
            1000,
            0.6,
            'pp',
        ),
        critMult: EquipmentStatCatalog.#stat(
            'attack.crit.totalMultiplier',
            '치명타 총배율',
            0.05,
            0.2,
            1000,
            1.5,
            'mult',
        ),
        pen: EquipmentStatCatalog.#stat(
            'attack.armorPen.flat',
            '고정 방어 관통',
            4,
            10,
            10,
            10000,
            'number',
            'scale',
        ),
        penRatio: EquipmentStatCatalog.#stat(
            'attack.armorPen.ratio',
            '비율 방어 관통',
            0.03,
            0.1,
            1000,
            0.7,
            'pp',
        ),
        hp: EquipmentStatCatalog.#stat(
            'health.maxHp',
            '최대 체력',
            8,
            20,
            10,
            10000,
            'number',
            'scale',
            'body',
        ),
        armor: EquipmentStatCatalog.#stat(
            'defense.armor',
            '방어력',
            5,
            15,
            10,
            10000,
            'number',
            'scale',
            'body',
        ),
        reduction: EquipmentStatCatalog.#stat(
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
        shield: EquipmentStatCatalog.#stat(
            'shield.capacityHp',
            '보호막',
            5,
            15,
            10,
            10000,
            'number',
            'scale',
            'body',
        ),
        regen: EquipmentStatCatalog.#stat(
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
        regenRatio: EquipmentStatCatalog.#stat(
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
        steal: EquipmentStatCatalog.#stat(
            'recovery.lifeSteal.ratio',
            '흡혈',
            0.01,
            0.04,
            1000,
            0.2,
            'pp',
            'limited',
            'body',
        ),
        move: EquipmentStatCatalog.#stat('movement.speedUnitsPerSec', '이동 속도', 0.2, 0.6, 10, 3),
        dash: EquipmentStatCatalog.#stat('dash.distanceUnits', '대시 거리', 0.2, 0.7, 10, 3),
        haste: EquipmentStatCatalog.#stat('ability.cooldown.haste', '대시 가속', 3, 10, 10, 100),
        rate: EquipmentStatCatalog.#stat('attack.ratePerSec', '초당 공격 횟수', 0.1, 0.3, 100, 2),
        range: EquipmentStatCatalog.#stat('attack.rangeUnits', '공격 사거리', 0.3, 1, 10, 5),
        projectileSpeed: EquipmentStatCatalog.#stat(
            'projectile.speedUnitsPerSec',
            '화살 속도',
            1,
            3,
            10,
            15,
        ),
        scatter: EquipmentStatCatalog.#stat(
            'projectile.count',
            '영혼 확산 사격 추가 화살',
            1,
            2,
            1,
            4,
            'count',
        ),
        pickup: EquipmentStatCatalog.#stat(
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
        soulPower: EquipmentStatCatalog.#stat(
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
        soulMove: EquipmentStatCatalog.#stat(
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
        soulRate: EquipmentStatCatalog.#stat(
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
        soulRange: EquipmentStatCatalog.#stat(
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
}
const STAT = EquipmentStatCatalog.definitions;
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
        effect: '영혼 회수 반경 소폭 증가',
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

export { SLOT, RARITY, BASE, LOOT, FUSION_SHARE, STAT, DEFINITIONS, POOL };

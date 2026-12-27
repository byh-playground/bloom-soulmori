import { SLOT, LOOT, STAT, DEFINITIONS, BASE } from './equipment-catalog.js';
import { ProfileSchema } from './profile-schema.js';
import { ArcherLooks } from './looks.js';

export class RaidLoadout {
    static validateRaidLoadout(loadout, look) {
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
        ProfileSchema.validateProfile({
            items,
            nextId,
            equipped,
            nextRun: 1,
            seed: 1,
            clears: Array(LOOT.tiers).fill(0),
            run: null,
            lastResult: null,
        });
        return RaidLoadout.computeProfile(loadout, look);
    }
    static computeProfile(loadout, look) {
        const sum = Object.fromEntries(Object.keys(STAT).map((k) => [k, 0]));
        for (const i of Object.values(loadout)) {
            if (i === null) continue;
            const d = DEFINITIONS[i.defId];
            for (const [k, v] of Object.entries(i.stats)) sum[k] += v.current;
            for (const [k, v] of Object.entries(d.fixed)) sum[k] += v;
        }
        const s = (k) => Math.min(sum[k], STAT[k].limit);
        const rate = Math.max(BASE.rate, Math.min(4, BASE.rate + s('rate')));
        return Object.freeze({
            look: ArcherLooks.normalize(look),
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
    static mitigatedDamage(raw, armor, reduction = 0, pen = 0, penRatio = 0) {
        const effective = Math.max(0, armor * (1 - penRatio) - pen);
        return Math.max(
            1,
            Math.round(((raw * LOOT.armorScale) / (LOOT.armorScale + effective)) * (1 - reduction)),
        );
    }
}

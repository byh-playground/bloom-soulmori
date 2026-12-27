import {
    LOOT,
    DEFINITIONS,
    RARITY,
    EquipmentFusion,
    STAT,
    POOL,
    SLOT,
} from './equipment-catalog.js';
import { ProgressionProfile } from './progression-profile.js';
import { RaidTransportRoute } from '../raid/relay/raid-transport-route.js';

export class ProfileSchema {
    static #profileAssertion(x, msg) {
        if (!x) throw Error(msg || '저장 데이터 형식 오류');
    }
    static #naturalNumber(x) {
        return Number.isSafeInteger(x) && x >= 0;
    }
    static validateProfile(p) {
        const ok = ProfileSchema.#profileAssertion;
        const nat = ProfileSchema.#naturalNumber;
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
            const { max, used } = EquipmentFusion.fusionSlots(i);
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
            ok(id === null || DEFINITIONS[ProgressionProfile.itemOf(p, id)?.defId]?.slot === slot);
        }
        if (p.run !== null) ProfileSchema.#validatePendingRun(p);
        if (p.lastResult !== null) ProfileSchema.#validateLastResult(p);
    }
    static #validatePendingRun(p) {
        const ok = ProfileSchema.#profileAssertion;
        const nat = ProfileSchema.#naturalNumber;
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
            ok(
                p.run.mode === 'online' &&
                    RaidTransportRoute.isPrivateRaidChannel(p.run.privateChannel, p.run.tier),
            );
        for (const k of Object.keys(SLOT)) {
            ok(
                JSON.stringify(p.run.loadout[k]) ===
                    JSON.stringify(ProgressionProfile.itemOf(p, p.equipped[k]) ?? null),
                '진행 중 장비가 변경됨',
            );
        }
    }
    static #validateLastResult(p) {
        const ok = ProfileSchema.#profileAssertion;
        const nat = ProfileSchema.#naturalNumber;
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

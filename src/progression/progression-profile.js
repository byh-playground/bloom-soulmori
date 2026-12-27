import { ArcherLooks } from './looks.js';
import { SLOT, LOOT, DEFINITIONS, EquipmentFusion, RARITY } from './equipment-catalog.js';
import { RaidTransportRoute } from '../raid/relay/raid-transport-route.js';
import { SeededPRNG } from '../vendor/gamekit/deterministic.js';
import { RAID_COMPATIBILITY } from '../raid/network-settings.js';
import { EquipmentRoll } from './equipment-roll.js';

// GameKit supplies exactly one transaction draft per owner; the saved DTO stays plain.
export class ProgressionProfile {
    static defaultProfile(seed) {
        return {
            look: ArcherLooks.normalize(),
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
    static itemOf(p, id) {
        return p.items.find((i) => i.id === id);
    }
    static equipped(p, id) {
        return typeof id === 'string' && Object.values(p.equipped).includes(id);
    }
    static getLoadout(p) {
        return Object.fromEntries(
            Object.keys(SLOT).map((k) => [
                k,
                structuredClone(ProgressionProfile.itemOf(p, p.equipped[k]) ?? null),
            ]),
        );
    }
    static getStageProgress(p) {
        const firstUncleared = p.clears.findIndex((count) => count === 0);
        const completed = firstUncleared === -1;
        const nextTier = completed ? LOOT.tiers : firstUncleared + 1;
        return { nextTier, completed };
    }
    #draft;
    constructor(draft) {
        this.#draft = draft;
    }
    selectLook(id) {
        this.#draft.look = ArcherLooks.normalize(id);
    }
    normalizeSavedLooks() {
        this.selectLook(this.#draft.look);
        if (this.#draft.run) this.#draft.run.look = ArcherLooks.normalize(this.#draft.run.look);
    }
    #makeItem(defId, tier, rarity, values) {
        return {
            id: `i${this.#draft.nextId++}`,
            defId,
            tier,
            rarity,
            fusions: 0,
            stats: Object.fromEntries(
                Object.entries(values).map(([id, v]) => [id, { original: v, current: v }]),
            ),
        };
    }
    #requireMenu() {
        if (this.#draft.run) throw Error('진행 중인 던전을 먼저 종료해 주세요.');
    }
    equipItem(id) {
        this.#requireMenu();
        const i = ProgressionProfile.itemOf(this.#draft, id);
        if (!i) throw Error('장비가 없습니다.');
        this.#draft.equipped[DEFINITIONS[i.defId].slot] = i.id;
    }
    fuseItem(mainId, donorId) {
        this.#requireMenu();
        const main = ProgressionProfile.itemOf(this.#draft, mainId);
        const donor = ProgressionProfile.itemOf(this.#draft, donorId);
        if (!main || !donor || ProgressionProfile.equipped(this.#draft, donorId))
            throw Error('장착 중이거나 없는 장비는 소비할 수 없습니다.');
        if (!EquipmentFusion.fusionSlots(main).remaining) throw Error('합성 한도를 다 사용했어요.');
        const rows = EquipmentFusion.previewFusion(main, donor);
        if (!rows.length) throw Error('추가할 수 있는 스탯이 없습니다.');
        main.fusions = EquipmentFusion.fusionSlots(main).used + 1;
        for (const { id, to } of rows) {
            main.stats[id] ??= { original: 0, current: 0 };
            main.stats[id].current = to;
        }
        this.#draft.items = this.#draft.items.filter((item) => item.id !== donorId);
        return rows;
    }
    beginProgressionRun(requestedTier, mode, previous) {
        const { nextTier } = ProgressionProfile.getStageProgress(this.#draft);
        if (requestedTier > nextTier) throw Error('앞선 스테이지를 먼저 정복해 주세요.');
        return this.beginRun(requestedTier ?? nextTier, mode, previous);
    }
    beginRun(tier, mode = 'local', { id, channel, privateChannel } = {}) {
        if (!['local', 'online'].includes(mode)) throw Error('잘못된 실행 환경');
        if (!Number.isInteger(tier) || tier < 1 || tier > LOOT.tiers)
            throw Error('잘못된 던전 단계');
        if (
            privateChannel !== undefined &&
            (mode !== 'online' || !RaidTransportRoute.isPrivateRaidChannel(privateChannel, tier))
        )
            throw Error('잘못된 파티 전용 채널');
        if (this.#draft.run?.privateChannel)
            throw Error('진행 중인 파티 도전을 먼저 종료해 주세요.');
        if (id === undefined) this.#requireMenu();
        else if (this.#draft.run?.id !== id)
            throw Error('도전이 변경됐어요. 메인에서 다시 시작해 주세요.');
        const rng = new SeededPRNG(this.#draft.seed);
        const seed = rng.nextUint32();
        this.#draft.seed = rng.state;
        this.#draft.run = {
            freshLoot: !this.#draft.firstFieldRoom,
            id: this.#draft.nextRun++,
            tier,
            seed,
            loadout: ProgressionProfile.getLoadout(this.#draft),
            look: ArcherLooks.normalize(this.#draft.look),
            mode,
        };
        if (mode === 'online') {
            this.#draft.run.version = RAID_COMPATIBILITY.version;
            if (privateChannel) this.#draft.run.privateChannel = privateChannel;
            else if (channel) this.#draft.run.previousChannel = channel;
        }
        return this.#draft.run;
    }
    collectFieldLoot(id, details = {}) {
        if (this.#draft.run?.id !== id) return false;
        const run = this.#draft.run;
        let changed = false;
        if (details.firstRoom === true && !this.#draft.firstFieldRoom) {
            this.#draft.firstFieldRoom = true;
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
            const { defId, values } = new EquipmentRoll(rollSeed).item(run.tier, rarity);
            const item = this.#makeItem(defId, run.tier, rarity, values);
            this.#draft.items.push(item);
            run.loot[key] = item.id;
            changed = true;
        }
        return changed;
    }
    settleRun(id, status, details = {}) {
        if (!['cleared', 'failed', 'abandoned'].includes(status)) throw Error('결과 오류');
        if (!this.#draft.run || this.#draft.run.id !== id) return null;
        this.collectFieldLoot(id, details);
        const run = this.#draft.run;
        const rewards = Object.values(run.loot ?? {});
        if (status === 'cleared') this.#draft.clears[run.tier - 1]++;
        this.#draft.lastResult = {
            id,
            tier: run.tier,
            status,
            items: rewards,
            damage: Math.max(0, Math.min(100, Math.round(Number(details.damage) || 0))),
            souls: Math.max(0, Math.min(6, Math.round(Number(details.souls) || 0))),
        };
        this.#draft.run = null;
        return this.#draft.lastResult;
    }
}

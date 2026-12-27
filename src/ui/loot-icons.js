import { MAX_FIELD_DROPS } from '../dungeon/loot.js';
import { EquipmentRoll, RARITY } from '../progression/model.js';
import { equipmentSvg } from './equipment-icons.js';
import { SLOT } from '../progression/equipment-catalog.js';

export class LootBadges {
    static #waitForBadgePaint() {
        return new Promise((resolve) => {
            let frames = 6;
            let frame;
            // An occluded/background tab may stop delivering animation callbacks.
            const timeout = setTimeout(() => {
                cancelAnimationFrame(frame);
                resolve();
            }, 500);
            function next() {
                if (--frames > 0) frame = requestAnimationFrame(next);
                else {
                    clearTimeout(timeout);
                    resolve();
                }
            }
            frame = requestAnimationFrame(next);
        });
    }

    #selectSlot(item, slot) {
        if (item.slot === slot) return;
        if (item.slot) item.icons[item.slot].hidden = true;
        item.icons[slot].hidden = false;
        item.tag.dataset.slot = slot;
        item.slot = slot;
    }

    #layer;
    #point;
    #free;
    #visible = new Map();
    #revision;

    constructor(layer, point, pool) {
        this.#layer = layer;
        this.#point = point;
        this.#free = pool;
    }

    async prepare(loading) {
        if (document.hidden || loading.hidden) return;
        const previousBackground = loading.style.backgroundColor;
        const samples = Object.keys(SLOT).map((slot, index) => {
            const item = this.#free[index];
            this.#selectSlot(item, slot);
            item.tag.hidden = false;
            item.tag.style.transform = `translate(${32 + index * 32}px, 32px)`;
            return item.tag;
        });
        loading.style.backgroundColor = '#0d1727';
        this.#layer.append(...samples);
        try {
            await LootBadges.#waitForBadgePaint();
        } finally {
            for (const tag of samples) {
                tag.hidden = true;
                tag.remove();
            }
            loading.style.backgroundColor = previousBackground;
        }
    }

    #clearMissing(keep) {
        for (const [key, item] of this.#visible) {
            if (keep?.has(key)) continue;
            item.tag.remove();
            this.#free.push(item);
            this.#visible.delete(key);
        }
    }

    #take(key) {
        const existing = this.#visible.get(key);
        if (existing) return existing;
        const item = this.#free.pop();
        if (!item) throw Error('아이템 배지 표시 한도를 초과했습니다.');
        item.tag.hidden = true;
        item.px = undefined;
        item.py = undefined;
        this.#layer.append(item.tag);
        this.#visible.set(key, item);
        return item;
    }

    #update(loot) {
        this.#clearMissing(new Set(loot.drops.map(({ key }) => key)));
        for (const drop of loot.drops) {
            const item = this.#take(drop.key);
            if (item.seed !== drop.rollSeed) {
                this.#selectSlot(item, EquipmentRoll.fieldLootSlot(drop.rollSeed));
                item.seed = drop.rollSeed;
            }
            if (item.rarity !== drop.rarity) {
                item.tag.style.setProperty('--loot-color', RARITY[drop.rarity].color);
                item.tag.dataset.rarity = RARITY[drop.rarity].name;
                item.rarity = drop.rarity;
            }
            item.x = drop.x;
            item.z = drop.z;
        }
    }

    draw(loot, camera, playing) {
        if (!playing) {
            this.#clearMissing();
            this.#revision = undefined;
            return;
        }
        if (this.#revision !== loot.revision) {
            this.#update(loot);
            this.#revision = loot.revision;
        }
        if (!this.#visible.size) return;
        const width = window.innerWidth;
        const height = window.innerHeight;
        for (const item of this.#visible.values()) {
            const point = this.#point.set(item.x, 2.8, item.z).project(camera);
            const x = Math.round(((point.x + 1) * width) / 2);
            const y = Math.round(((1 - point.y) * height) / 2);
            const hidden =
                Math.abs(point.z) > 1 || x < 16 || x > width - 16 || y < 16 || y > height - 16;
            if (item.tag.hidden !== hidden) item.tag.hidden = hidden;
            if (hidden || (x === item.px && y === item.py)) continue;
            item.px = x;
            item.py = y;
            item.tag.style.transform = `translate(${x}px, ${y}px)`;
        }
    }

    // Picking up uses the world drop; the icon is only the screen-space indicator.
    static createLootIcons(layer, point, preload, loading) {
        const readBadges = preload.registerFactory(
            'field-loot-badges',
            () => {
                const pool = [];
                for (let i = 0; i < MAX_FIELD_DROPS; i++) {
                    const tag = document.createElement('span');
                    const content = document.createElement('i');
                    tag.className = 'loot-icon';
                    tag.hidden = true;
                    tag.append(content);
                    const icons = {};
                    for (const slot of Object.keys(SLOT)) {
                        const icon = document.createElement('span');
                        icon.hidden = true;
                        icon.innerHTML = equipmentSvg(slot);
                        content.append(icon);
                        icons[slot] = icon;
                    }
                    pool.push({ tag, icons });
                }
                return new LootBadges(layer, point, pool);
            },
            { prepare: (resource) => resource.prepare(loading) },
        );
        return (loot, camera, playing) => readBadges().draw(loot, camera, playing);
    }
}
export const createLootIcons = LootBadges.createLootIcons;

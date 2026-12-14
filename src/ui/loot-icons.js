import { fieldLootSlot, RARITY } from '../progression/model.js';
import { equipmentSvg } from './equipment-icons.js';
import { SLOT } from '../progression/equipment-catalog.js';

function makeBadge() {
    const tag = document.createElement('span');
    tag.className = 'loot-icon';
    return tag;
}

function waitForBadgePaint() {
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

async function prepareLootBadges(layer, loading) {
    if (document.hidden || loading.hidden) return;
    const previousBackground = loading.style.backgroundColor;
    const samples = Object.keys(SLOT).map((slot, index) => {
        const tag = makeBadge();
        tag.dataset.slot = slot;
        tag.innerHTML = `<i>${equipmentSvg(slot)}</i>`;
        tag.style.transform = `translate(${32 + index * 32}px, 32px)`;
        return tag;
    });
    loading.style.backgroundColor = '#0d1727';
    layer.append(...samples);
    try {
        await waitForBadgePaint();
    } finally {
        for (const tag of samples) tag.remove();
        loading.style.backgroundColor = previousBackground;
    }
}

// Screen-space so the silhouettes stay readable through downsampling and camera motion.
// The indicator never receives pointer input; picking up still uses the world drop.
export function createLootIcons(layer, point, preload, loading) {
    preload.register('field-loot-badges', layer, {
        prepare: (resource) => prepareLootBadges(resource, loading),
    });
    const visible = new Map();
    let revision = -1;
    let active = false;
    function update(loot) {
        const keep = new Set();
        for (const drop of loot.drops) {
            keep.add(drop.key);
            let item = visible.get(drop.key);
            if (!item) {
                const tag = makeBadge();
                tag.hidden = true;
                layer.append(tag);
                item = { tag };
                visible.set(drop.key, item);
            }
            if (item.seed !== drop.rollSeed) {
                const slot = fieldLootSlot(drop.rollSeed);
                item.tag.innerHTML = `<i>${equipmentSvg(slot)}</i>`;
                item.tag.dataset.slot = slot;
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
        for (const [key, item] of visible) {
            if (keep.has(key)) continue;
            item.tag.remove();
            visible.delete(key);
        }
    }
    return function drawLootIcons(loot, camera, playing) {
        if (!playing) {
            if (active) {
                for (const item of visible.values()) item.tag.remove();
                visible.clear();
            }
            active = false;
            return;
        }
        if (!active || revision !== loot.revision) {
            update(loot);
            revision = loot.revision;
            active = true;
        }
        if (!visible.size) return;
        const width = window.innerWidth;
        const height = window.innerHeight;
        for (const item of visible.values()) {
            point.set(item.x, 2.8, item.z).project(camera);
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
    };
}

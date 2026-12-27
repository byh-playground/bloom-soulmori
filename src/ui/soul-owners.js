import { RAID_NETWORK_SETTINGS } from '../raid/network-settings.js';

// Presentation only. Resolve ownership at draw time, after the local player
// and all remote bodies have been restored from a possible checkpoint.
const own = { color: '#61f6ea', marker: '◆', mine: true };
const colors = ['#c7a3ff', '#ff9cb6', '#a8dcff', '#d5ee89', '#f5bc8c', '#bac2ff'];
const teammates = Array.from({ length: RAID_NETWORK_SETTINGS.capacity }, (_, i) => ({
    color: colors[i % colors.length],
    marker: String(i + 1),
    mine: false,
}));

export class SoulOwners {
    #paintSoulBodies(units, owners, painted) {
        for (const soul of units) {
            if (!soul.isUserSoul || !soul.root.visible) continue;
            const style = owners.get(soul.ownerId);
            if (!style || painted.get(soul) === style) continue;
            // Reuse existing material instances and the translucent archer batch.
            soul.rig.traverse((node) => {
                if (!node.isMesh) return;
                const m = node.material;
                m.emissive.set(style.color);
                m.emissiveIntensity = style.mine ? 0.55 : 0.28;
                m.opacity = style.mine ? 0.66 : 0.41;
            });
            painted.set(soul, style);
        }
    }

    #paintSoulRemnants(wisps, owners, painted) {
        for (const w of wisps) {
            const style = owners.get(w.soul.ownerId);
            if (!style || painted.get(w) === style) continue;
            for (const mesh of [w.core, w.halo]) {
                mesh.material.color.set(style.color);
                mesh.material.emissive.set(style.color);
                mesh.material.emissiveIntensity = style.mine ? 0.95 : 0.2;
            }
            w.halo.material.opacity = style.mine ? 0.9 : 0.35;
            painted.set(w, style);
        }
    }

    #visibleDropPoint(point, wisp, camera) {
        point.copy(wisp.group.position);
        point.y += 0.86;
        point.project(camera);
        return !(Math.abs(point.x) > 1 || Math.abs(point.y) > 1 || Math.abs(point.z) > 1);
    }

    #drawOwnedDrop(node, style, point, reveal) {
        if (reveal) node.hidden = false;
        if (node.textContent !== style.marker) {
            node.textContent = style.marker;
            node.className = style.mine ? 'soul-drop mine' : 'soul-drop';
            node.style.color = style.color;
        }
        const x = Math.round(((1 + point.x) * innerWidth) / 2);
        const y = Math.round(((1 - point.y) * innerHeight) / 2);
        node.style.transform = `translate(${x}px,${y}px) translate(-50%,-100%)`;
    }

    constructor(layer, point) {
        this.#layer = layer;
        this.#point = point;
    }
    #layer;
    #point;
    #owners = new Map();
    #present = new Set();
    #painted = new WeakMap();
    #drops = [];
    #visible = 0;
    get owners() {
        return this.#owners;
    }

    prepare(players, player, units, wisps) {
        // Bind a colour and number for the lifetime of the seat, including
        // during rollback. Someone leaving must not relabel everybody else.
        this.#present.clear();
        for (const body of players.values()) this.#present.add(body.id);
        for (const id of this.#owners.keys()) if (!this.#present.has(id)) this.#owners.delete(id);
        for (const body of players.values()) {
            if (body === player) {
                this.#owners.set(body.id, own);
                continue;
            }
            if (!this.#owners.has(body.id) || this.#owners.get(body.id) === own) {
                const used = new Set(this.#owners.values());
                this.#owners.set(
                    body.id,
                    teammates.find((style) => !used.has(style)),
                );
            }
        }
        this.#paintSoulBodies(units, this.#owners, this.#painted);
        this.#paintSoulRemnants(wisps, this.#owners, this.#painted);
    }

    drawDrops(wisps, camera, playing) {
        let count = 0;
        for (const w of wisps) {
            if (!playing) break;
            const style = this.#owners.get(w.soul.ownerId);
            if (!style) continue;
            if (!this.#visibleDropPoint(this.#point, w, camera)) continue;
            let node = this.#drops[count];
            if (!node) {
                node = document.createElement('b');
                this.#layer.append(node);
                this.#drops.push(node);
            }
            this.#drawOwnedDrop(node, style, this.#point, count >= this.#visible);
            count++;
        }
        for (let i = count; i < this.#visible; i++) this.#drops[i].hidden = true;
        this.#visible = count;
    }
}
export function createSoulOwners(...args) {
    const owner = new SoulOwners(...args);
    return {
        prepare: owner.prepare.bind(owner),
        drawDrops: owner.drawDrops.bind(owner),
        owners: owner.owners,
    };
}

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

function paintSoulBodies(units, owners, painted) {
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

function paintSoulRemnants(wisps, owners, painted) {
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

function visibleDropPoint(point, wisp, camera) {
    point.copy(wisp.group.position);
    point.y += 0.86;
    point.project(camera);
    return !(Math.abs(point.x) > 1 || Math.abs(point.y) > 1 || Math.abs(point.z) > 1);
}

function drawOwnedDrop(node, style, point, reveal) {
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

export function createSoulOwners(layer, point) {
    const owners = new Map();
    const present = new Set();
    const painted = new WeakMap();
    const drops = [];
    let visible = 0;

    function prepare(players, player, units, wisps) {
        // Bind a colour and number for the lifetime of the seat, including
        // during rollback. Someone leaving must not relabel everybody else.
        present.clear();
        for (const body of players.values()) present.add(body.id);
        for (const id of owners.keys()) if (!present.has(id)) owners.delete(id);
        for (const body of players.values()) {
            if (body === player) {
                owners.set(body.id, own);
                continue;
            }
            if (!owners.has(body.id) || owners.get(body.id) === own) {
                const used = new Set(owners.values());
                owners.set(
                    body.id,
                    teammates.find((style) => !used.has(style)),
                );
            }
        }
        paintSoulBodies(units, owners, painted);
        paintSoulRemnants(wisps, owners, painted);
    }

    function drawDrops(wisps, camera, playing) {
        let count = 0;
        for (const w of wisps) {
            if (!playing) break;
            const style = owners.get(w.soul.ownerId);
            if (!style) continue;
            if (!visibleDropPoint(point, w, camera)) continue;
            let node = drops[count];
            if (!node) {
                node = document.createElement('b');
                layer.append(node);
                drops.push(node);
            }
            drawOwnedDrop(node, style, point, count >= visible);
            count++;
        }
        for (let i = count; i < visible; i++) drops[i].hidden = true;
        visible = count;
    }
    return { prepare, drawDrops, owners };
}

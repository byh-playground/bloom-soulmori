import { DUNGEON } from '../raid/simulation/rules.js';

// The wings, halo and two-dot face share the same pixel grid. Keep this
// separate from the small, temporary wisps that restore an AI archer.
const emblem = `<svg viewBox="0 0 30 20" shape-rendering="crispEdges" aria-hidden="true">
    <path fill="#10243b" d="M10 0h10v1h2v3h-2v1h-1v1h2v2h2V7h3V5h4v7h-2v3h-2v2h-5v2h-3v1h-6v-1H9v-2H4v-2H2v-3H0V5h4v2h3v1h2V6h2V5h-1V4H8V1h2z"/>
    <path fill="#f9b946" d="M10 1h10v1h1v1h-1v1H10V3H9V2h1zM1 7h2v1h3v1h3v7H5v-2H3v-3H1zM29 7h-2v1h-3v1h-3v7h4v-2h2v-3h2z"/>
    <path fill="#fff4c2" d="M11 1h8v1h-8zM1 7h2v1h3v1h2v2H4v-1H1zM4 12h4v2H6v-1H4zM29 7h-2v1h-3v1h-2v2h4v-1h3zM26 12h-4v2h2v-1h2z"/>
    <path fill="#14314a" d="M12 2h6v1h-6z"/>
    <path fill="#13babb" d="M12 6h6v1h2v2h1v7h-2v2h-3v1h-2v-1h-3v-2H9V9h1V7h2z"/>
    <path fill="#71fff1" d="M12 6h6v1h2v2h1v5h-2v2h-8v-2H9V9h1V7h2z"/>
    <path fill="#f5ffff" d="M12 6h6v1h-6zM10 8h2v2h-2z"/>
    <path fill="#10243b" d="M11 10h2v2h-2zM17 10h2v2h-2zM14 13h2v1h-2z"/>
</svg>`;

function createBeacon(layer) {
    const node = document.createElement('div');
    node.className = 'main-soul';
    node.setAttribute('aria-hidden', 'true');
    node.innerHTML = `<div class="main-soul-radius"></div><div class="main-soul-flag">
        <div class="main-soul-caption"><b class="main-soul-title"></b><small></small>
        <div class="main-soul-progress"><i></i></div></div>${emblem}</div>`;
    layer.append(node);
    return {
        node,
        radius: node.firstElementChild,
        flag: node.lastElementChild,
        title: node.querySelector('b'),
        time: node.querySelector('small'),
        fill: node.querySelector('i'),
    };
}

// Submit the real rescue ellipse and icon before combat. The first rounded
// outline can otherwise stall browser rasterization when a player falls.
export function prepareRescueMarker(layer) {
    const beacon = createBeacon(layer);
    beacon.node.style.transform = 'translate(50vw, 50vh)';
    beacon.radius.style.width = '144px';
    beacon.radius.style.height = '88px';
    beacon.title.textContent = '구조';
    beacon.time.textContent = '1초';
}

// Avoid stacking two rescue bars at the same death location. Only the flag
// moves. The ground circle always stays centred on the gameplay anchor.
function flagOffset(pool, count, x, y, raise) {
    for (let row = 0; row < 3; row++) {
        let blocked = false;
        for (let i = 0; i < count; i++) {
            const placed = pool[i];
            if (Math.abs(placed.x - x) < 74 && Math.abs(placed.y - placed.raise - y + raise) < 65) {
                blocked = true;
                break;
            }
        }
        if (!blocked || y - raise < 135) break;
        raise += 66;
    }
    return raise;
}

function createEdgeHint(layer) {
    const node = document.createElement('div');
    node.className = 'main-soul-edge';
    node.setAttribute('aria-hidden', 'true');
    node.hidden = true;
    node.innerHTML = '<span>▶</span>동료 영혼';
    layer.append(node);
    return node;
}

function layoutBeacon(beacon, x, y, raise, w, h, show) {
    if (show) beacon.node.hidden = false;
    if (beacon.x !== x || beacon.y !== y) {
        beacon.node.style.transform = `translate(${x}px,${y}px)`;
        beacon.x = x;
        beacon.y = y;
    }
    if (beacon.raise !== raise) {
        beacon.flag.style.bottom = raise + 'px';
        beacon.raise = raise;
    }
    if (beacon.w !== w || beacon.h !== h) {
        beacon.radius.style.width = w + 'px';
        beacon.radius.style.height = h + 'px';
        beacon.w = w;
        beacon.h = h;
    }
}

function rescueTitle(own, near, ownerMarker) {
    if (own) return '내 영혼';
    if (near) return '구조 중';
    return (ownerMarker ?? '') + '번 구조';
}

function updateRescueBadge(beacon, owner, near, title, progress) {
    if (beacon.owner !== owner) {
        beacon.node.dataset.owner = owner;
        beacon.owner = owner;
    }
    if (beacon.near !== near) {
        beacon.node.dataset.near = String(near);
        beacon.near = near;
    }
    if (beacon.label !== title) {
        beacon.title.textContent = title;
        beacon.label = title;
    }
    if (beacon.progress !== progress) {
        beacon.fill.style.transform = `scaleX(${progress})`;
        const remaining = Math.ceil(((1 - progress) * DUNGEON.rescueMs) / 100 - 1e-8) / 10;
        if (remaining !== beacon.remaining) {
            beacon.time.textContent = remaining + '초';
            beacon.remaining = remaining;
        }
        beacon.progress = progress;
    }
}

function rescueDistance(pos, origin) {
    return (pos.x - origin.x) ** 2 + (pos.z - origin.z) ** 2;
}

function measureRescueRadius(frame, camera) {
    // Orthographic, roll-free raid camera. Project the XZ circle
    // onto the camera's right/up axes once without reading DOM layout.
    const view = camera.matrixWorld.elements;
    const lens = camera.projectionMatrix.elements;
    const radius = DUNGEON.rescueRadius;
    frame.w = Math.round(frame.width * radius * lens[0] * Math.hypot(view[0], view[2]));
    frame.h = Math.round(frame.height * radius * lens[5] * Math.hypot(view[4], view[6]));
}

function flagClearance(forming, near, progress, height) {
    if (forming) return Math.max(36, height * 0.85);
    return near || progress > 0 ? Math.round(height * 0.55) : 0;
}

function showRescueBeacon(beacon, pool, count, visible, frame, point, body, owners, returning) {
    const { width, height, w, h, near, mine } = frame;
    const x = Math.round(((1 + point.x) * width) / 2);
    const y = Math.round(((1 - point.y) * height) / 2);
    const progress = body.participant.rescueProgress;
    const forming = returning.has(body.id);
    beacon.node.classList.toggle('returning', forming);
    const clearance = flagClearance(forming, near, progress, h);
    const raise = flagOffset(pool, count, x, y, Math.min(clearance, Math.max(0, y - 68)));
    layoutBeacon(beacon, x, y, raise, w, h, count >= visible);
    updateRescueBadge(
        beacon,
        mine ? 'mine' : 'ally',
        near,
        rescueTitle(mine, near, mine || near ? undefined : owners?.get(body.id)?.marker),
        progress,
    );
}

function recordEdgeCandidate(frame, point, body, player) {
    if (!frame.canHelp || body === player) return;
    const distance = rescueDistance(player.root.position, body.deathOrigin);
    if (!(distance < frame.nearest)) return;
    frame.nearest = distance;
    frame.edgeX = point.x * frame.width;
    frame.edgeY = -point.y * frame.height;
}

function projectRescue(frame, point, body, player, camera) {
    const origin = body.deathOrigin;
    if (!origin || body.participant.phase !== 'eliminated') return false;
    point.copy(origin).project(camera);
    if (Math.abs(point.z) > 1) return false;
    if (Math.abs(point.x) > 1 || Math.abs(point.y) > 1) {
        recordEdgeCandidate(frame, point, body, player);
        return false;
    }
    frame.mine = body === player;
    if (!frame.mine) frame.allyVisible = true;
    frame.near =
        frame.canHelp && rescueDistance(player.root.position, origin) <= DUNGEON.rescueRadius ** 2;
    return true;
}

function createRescueEdge(layer) {
    let edgeHint, lastEdgePose;
    return function paintEdge({ width, height, edgeX, edgeY, nearest, allyVisible }) {
        if (allyVisible || nearest === Infinity) {
            if (edgeHint) edgeHint.hidden = true;
            return;
        }
        edgeHint ??= createEdgeHint(layer);
        // Keep one directional tag inside the battle area, clear of the HUD
        // rows and touch controls, even in short landscape viewports.
        const halfWidth = width / 2 - 56;
        const halfHeight = Math.max(24, Math.min(height * 0.29, height / 2 - 108));
        const fit = 1 / Math.max(Math.abs(edgeX) / halfWidth, Math.abs(edgeY) / halfHeight);
        const x = Math.round(width / 2 + edgeX * fit);
        const y = Math.round(height / 2 + edgeY * fit);
        const angle = Math.round((Math.atan2(edgeY, edgeX) * 180) / Math.PI);
        const pose = `${x},${y},${angle}`;
        if (lastEdgePose !== pose) {
            edgeHint.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%)`;
            edgeHint.style.setProperty('--soul-direction', angle + 'deg');
            lastEdgePose = pose;
        }
        if (edgeHint.hidden) edgeHint.hidden = false;
    };
}

export function createMainSouls(layer, point, returning) {
    if (!(returning instanceof Set)) throw new TypeError('Expected the returning soul ID set');
    const pool = [];
    const frame = {};
    const paintEdge = createRescueEdge(layer);
    let visible = 0;
    return function draw(players, player, camera, playing, owners) {
        frame.width = window.innerWidth;
        frame.height = window.innerHeight;
        frame.canHelp = !player.offline && player.participant.phase === 'alive';
        frame.allyVisible = false;
        frame.nearest = Infinity;
        frame.edgeX = frame.edgeY = 0;
        let count = 0;
        if (playing) {
            for (const body of players.values()) {
                if (!projectRescue(frame, point, body, player, camera)) continue;
                if (count === 0) measureRescueRadius(frame, camera);
                const beacon = (pool[count] ??= createBeacon(layer));
                showRescueBeacon(
                    beacon,
                    pool,
                    count,
                    visible,
                    frame,
                    point,
                    body,
                    owners,
                    returning,
                );
                count++;
            }
        }
        for (let i = count; i < visible; i++) pool[i].node.hidden = true;
        visible = count;
        paintEdge(frame);
    };
}

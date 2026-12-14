import { time } from '../raid/simulation/rules.js';

const ROW_HEIGHT = 12;
const MAX_RISE = 3 * ROW_HEIGHT;

// Search only a few rows above the head. A distant bar is hard to associate
// with its owner. The pool also holds the other bars' final screen positions.
function placeAbove(pool, count, x, y, width) {
    for (let rise = 0; rise < MAX_RISE; rise += ROW_HEIGHT) {
        let occupied = false;
        for (let i = 0; i < count; i++) {
            const other = pool[i];
            if (Math.abs(other.x - x) < width + 16 && Math.abs(other.y - (y - rise)) < ROW_HEIGHT) {
                occupied = true;
                break;
            }
        }
        if (!occupied) return y - rise;
    }
    return y - MAX_RISE;
}

function canDrawSoulTimer(soul) {
    return (
        soul.isUserSoul &&
        soul.root.visible &&
        soul.rig.visible &&
        !(soul.hp <= 0) &&
        !(soul.emergence > 0) &&
        !(soul.soulRemaining <= 0)
    );
}

function applyOwnerStyle(bar, style) {
    if (!style || bar.style === style) return;
    bar.track.dataset.owner = style.marker;
    bar.track.style.setProperty('--owner-color', style.color);
    bar.style = style;
}

function paintBar(bar, x, y, size, pixels, tone, show) {
    if (show) bar.track.hidden = false;
    if (bar.x !== x || bar.y !== y) {
        bar.track.style.transform = `translate(${x}px,${y}px)`;
        bar.x = x;
        bar.y = y;
    }
    if (bar.size !== size) {
        bar.track.style.width = size + 'px';
        bar.size = size;
    }
    if (bar.pixels !== pixels) {
        bar.fill.style.width = pixels + 'px';
        bar.pixels = pixels;
    }
    if (bar.tone !== tone) {
        bar.track.dataset.tone = tone;
        bar.tone = tone;
    }
}

// Use the same lifetime as the simulation. Resimulation, tab suspension and
// checkpoint restores can all move this value independently of wall time.
export function createSoulTimers(layer, point) {
    const pool = [];
    let visible = 0;

    function createBar() {
        const track = document.createElement('div');
        track.className = 'soul-timer';
        const fill = document.createElement('i');
        track.append(fill);
        layer.append(track);
        return { track, fill };
    }

    return function drawSoulTimers(units, player, camera, playing, owners) {
        const width = window.innerWidth;
        const height = window.innerHeight;
        const size = Math.round(Math.max(22, Math.min(34, height * 0.034)));
        let count = 0;
        for (const soul of units) {
            if (!playing) break;
            if (!canDrawSoulTimer(soul)) continue;
            point.copy(soul.root.position);
            point.y += 2.85;
            point.project(camera);
            if (Math.abs(point.x) > 1 || Math.abs(point.y) > 1 || Math.abs(point.z) > 1) continue;

            const own = soul.ownerId === player.id;
            const bar = (pool[count] ??= createBar());
            const style = owners.get(soul.ownerId);
            applyOwnerStyle(bar, style);
            const x = Math.round(((point.x + 1) * width) / 2 - size / 2);
            const y = placeAbove(
                pool,
                count,
                x,
                Math.round(((1 - point.y) * height) / 2) - 6,
                size,
            );
            const remaining = time.remainingMs(soul.soulRemaining);
            const total = soul.participant.profile.soulDurationMs;
            const pixels = Math.max(1, Math.round((size - 2) * Math.min(1, remaining / total)));
            const tone = remaining <= 2000 ? 'ending' : own ? 'mine' : 'ally';
            paintBar(bar, x, y, size, pixels, tone, count >= visible);
            count++;
        }
        for (let i = count; i < visible; i++) pool[i].track.hidden = true;
        visible = count;
    };
}

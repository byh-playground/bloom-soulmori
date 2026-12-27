import { time } from '../raid/simulation/rules.js';

const ROW_HEIGHT = 12;
const MAX_RISE = 3 * ROW_HEIGHT;

// Search only a few rows above the head. A distant bar is hard to associate
// with its owner. The pool also holds the other bars' final screen positions.
export class SoulTimers {
    static #placeAbove(pool, count, x, y, width) {
        for (let rise = 0; rise < MAX_RISE; rise += ROW_HEIGHT) {
            let occupied = false;
            for (let i = 0; i < count; i++) {
                const other = pool[i];
                if (
                    Math.abs(other.x - x) < width + 16 &&
                    Math.abs(other.y - (y - rise)) < ROW_HEIGHT
                ) {
                    occupied = true;
                    break;
                }
            }
            if (!occupied) return y - rise;
        }
        return y - MAX_RISE;
    }

    static #canDrawSoulTimer(soul) {
        return (
            soul.isUserSoul &&
            soul.root.visible &&
            soul.rig.visible &&
            !(soul.hp <= 0) &&
            !(soul.emergence > 0) &&
            !(soul.soulRemaining <= 0)
        );
    }

    #applyOwnerStyle(bar, style) {
        if (!style || bar.style === style) return;
        bar.track.dataset.owner = style.marker;
        bar.track.style.setProperty('--owner-color', style.color);
        bar.style = style;
    }

    #paintBar(bar, x, y, size, pixels, tone, show) {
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
    constructor(layer, point) {
        this.#layer = layer;
        this.#point = point;
    }
    #layer;
    #point;
    #pool = [];
    #visible = 0;

    createBar() {
        const track = document.createElement('div');
        track.className = 'soul-timer';
        const fill = document.createElement('i');
        track.append(fill);
        this.#layer.append(track);
        return { track, fill };
    }

    drawSoulTimers(units, player, camera, playing, owners) {
        const width = window.innerWidth;
        const height = window.innerHeight;
        const size = Math.round(Math.max(22, Math.min(34, height * 0.034)));
        let count = 0;
        for (const soul of units) {
            if (!playing) break;
            if (!SoulTimers.#canDrawSoulTimer(soul)) continue;
            this.#point.copy(soul.root.position);
            this.#point.y += 2.85;
            this.#point.project(camera);
            if (
                Math.abs(this.#point.x) > 1 ||
                Math.abs(this.#point.y) > 1 ||
                Math.abs(this.#point.z) > 1
            )
                continue;

            const own = soul.ownerId === player.id;
            const bar = (this.#pool[count] ??= this.createBar());
            const style = owners.get(soul.ownerId);
            this.#applyOwnerStyle(bar, style);
            const x = Math.round(((this.#point.x + 1) * width) / 2 - size / 2);
            const y = SoulTimers.#placeAbove(
                this.#pool,
                count,
                x,
                Math.round(((1 - this.#point.y) * height) / 2) - 6,
                size,
            );
            const remaining = time.remainingMs(soul.soulRemaining);
            const total = soul.participant.profile.soulDurationMs;
            const pixels = Math.max(1, Math.round((size - 2) * Math.min(1, remaining / total)));
            const tone = remaining <= 2000 ? 'ending' : own ? 'mine' : 'ally';
            this.#paintBar(bar, x, y, size, pixels, tone, count >= this.#visible);
            count++;
        }
        for (let i = count; i < this.#visible; i++) this.#pool[i].track.hidden = true;
        this.#visible = count;
    }
}

export function createSoulTimers(...args) {
    const owner = new SoulTimers(...args);
    return owner.drawSoulTimers.bind(owner);
}

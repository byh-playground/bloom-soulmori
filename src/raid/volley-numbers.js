// Presentation-only records: a world-space contact and incoming direction per hit.
// Reproject with the same camera used to draw the raid, then apply a short local hop.
const LIFE_MS = 460;
const LIFT_STEPS = [0, 14, 28, 42, 56, 70];
const REPLACE_AFTER_MS = 90;

export class VolleyNumbers {
    static #overlap(a, b) {
        return Math.abs(a.x - b.x) < (a.width + b.width) * 0.5 && Math.abs(a.y - b.y) < 13;
    }
    #projectVolleyNumber(r, impact, origin, view, t, width, height, reducedMotion) {
        impact.copy(r.point).project(view);
        origin.copy(r.origin).project(view);
        const dx = (impact.x - origin.x) * width;
        const dy = (impact.y - origin.y) * height;
        const sideways = dx / (Math.hypot(dx, dy) || 1);
        const x = (impact.x * 0.5 + 0.5) * width;
        const y = (0.5 - impact.y * 0.5) * height - 8;
        const hop = reducedMotion ? 0 : 50 * t - 40 * t * t;
        r.x = x + (reducedMotion ? 0 : sideways * 12 * t);
        r.y = y - hop;
        r.contactX = x;
        r.contactY = y;
        return hop;
    }

    #replaceOlderContact(record, placed) {
        for (let i = placed.length - 1; i >= 0; i--) {
            const older = placed[i];
            if (
                record.born - older.born >= REPLACE_AFTER_MS &&
                (!record.ally || older.ally) &&
                Math.abs(record.contactX - older.contactX) < 18 &&
                Math.abs(record.contactY - older.contactY) < 19
            ) {
                older.el.remove();
                placed.splice(i, 1);
            }
        }
    }

    #placeAtContact(record, placed, hop) {
        if (record.lift !== null) return true;
        // Replace only after the earlier number has been visible; never merge hits.
        this.#replaceOlderContact(record, placed);
        for (const step of LIFT_STEPS) {
            record.lift = record.contactY < 84 ? -step : step;
            record.y = record.contactY - hop - record.lift;
            if (!placed.some((other) => VolleyNumbers.#overlap(record, other))) return true;
        }
        return !record.ally;
    }

    #paintVolleyNumber(r, t, reducedMotion) {
        const scale = reducedMotion ? 1 : t < 0.16 ? 0.88 + 1.75 * t : 1.16 - 0.16 * t;
        const fade = Math.min(1, (1 - t) / 0.3);
        r.el.style.opacity = String(fade * (r.ally ? 0.6 : 1));
        r.el.style.transform = `translate3d(${r.x.toFixed(1)}px, ${r.y.toFixed(1)}px, 0) translate(-50%, -50%) scale(${scale.toFixed(3)})`;
    }

    #records = [];
    #placed = [];
    #impact;
    #origin;
    constructor(THREE) {
        this.#impact = new THREE.Vector3();
        this.#origin = new THREE.Vector3();
    }

    add(el, arrow, size, now) {
        this.#records.push({
            el,
            point: arrow.end.clone(),
            origin: arrow.start.clone(),
            width: Math.max(16, el.textContent.length * size * 0.7 + 3),
            lift: null,
            born: now,
            ally: el.classList.contains('ally-hit-pop'),
            x: 0,
            y: 0,
        });
    }
    draw(view, now, width, height, reducedMotion) {
        const records = this.#records,
            placed = this.#placed;
        if (!records.length) return;
        view.updateMatrixWorld();
        placed.length = 0;
        let write = 0;
        for (const r of records) {
            if (!r.el.isConnected) continue;
            const age = Math.max(0, now - r.born);
            if (age >= LIFE_MS) {
                r.el.remove();
                continue;
            }
            records[write++] = r;
            if (r.el.dataset.rollbackFading) continue;
            const t = age / LIFE_MS;
            const hop = this.#projectVolleyNumber(
                r,
                this.#impact,
                this.#origin,
                view,
                t,
                width,
                height,
                reducedMotion,
            );
            if (!this.#placeAtContact(r, placed, hop)) {
                r.el.remove();
                continue;
            }
            r.y = r.contactY - hop - r.lift;
            placed.push(r);
            this.#paintVolleyNumber(r, t, reducedMotion);
        }
        records.length = write;
        placed.length = 0;
    }
}
export function createVolleyNumbers(THREE) {
    return new VolleyNumbers(THREE);
}

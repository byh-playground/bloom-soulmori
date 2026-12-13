// Presentation-only records: a world-space contact and incoming direction per hit.
// Reproject with the same camera used to draw the raid, then apply a short local hop.
const LIFE_MS = 460;
const LIFT_STEPS = [0, 14, 28, 42, 56, 70];
const REPLACE_AFTER_MS = 90;
const overlaps = (a, b) =>
    Math.abs(a.x - b.x) < (a.width + b.width) * 0.5 && Math.abs(a.y - b.y) < 13;

export function createVolleyNumbers(THREE) {
    const records = [];
    const placed = [];
    const impact = new THREE.Vector3();
    const origin = new THREE.Vector3();

    return {
        add(el, arrow, size, now) {
            records.push({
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
        },
        draw(view, now, width, height, reducedMotion) {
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
                impact.copy(r.point).project(view);
                origin.copy(r.origin).project(view);
                const t = age / LIFE_MS;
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
                if (r.lift === null) {
                    // A new beat at the same contact takes over from the previous
                    // one after it has been visible. Nothing is merged or delayed.
                    for (let i = placed.length - 1; i >= 0; i--) {
                        const older = placed[i];
                        if (
                            r.born - older.born >= REPLACE_AFTER_MS &&
                            (!r.ally || older.ally) &&
                            Math.abs(x - older.contactX) < 18 &&
                            Math.abs(y - older.contactY) < 19
                        ) {
                            older.el.remove();
                            placed.splice(i, 1);
                        }
                    }
                    // Try the actual contact first; lift only when it is occupied.
                    let available = false;
                    for (const step of LIFT_STEPS) {
                        r.lift = y < 84 ? -step : step;
                        r.y = y - hop - r.lift;
                        available = !placed.some((other) => overlaps(r, other));
                        if (available) break;
                    }
                    if (!available && r.ally) {
                        r.el.remove();
                        continue;
                    }
                }
                r.y = y - hop - r.lift;
                placed.push(r);
                const scale = reducedMotion ? 1 : t < 0.16 ? 0.88 + 1.75 * t : 1.16 - 0.16 * t;
                const fade = Math.min(1, (1 - t) / 0.3);
                r.el.style.opacity = String(fade * (r.ally ? 0.6 : 1));
                r.el.style.transform = `translate3d(${r.x.toFixed(1)}px, ${r.y.toFixed(1)}px, 0) translate(-50%, -50%) scale(${scale.toFixed(3)})`;
            }
            records.length = write;
            placed.length = 0;
        },
    };
}

const COMIC_POP_LIMIT = 32;
const ALLY_HIT_POP_LIMIT = COMIC_POP_LIMIT / 4;

export class RaidComicText {
    #ports;
    constructor({ camera, isReplaying, volleyNumbers, volleyNumberClock, clamp }) {
        this.#ports = { camera, isReplaying, volleyNumbers, volleyNumberClock, clamp };
    }
    spawnComicText(worldPos, text, color = '#ffffff', size = '18px', style = '', volley = null) {
        const { camera, isReplaying, volleyNumbers, volleyNumberClock, clamp } = this.#ports;
        if (isReplaying()) return;
        // A teammate volley must not consume the space for dodge, damage or rescue feedback.
        if (
            document.querySelectorAll('.comic-pop').length >= COMIC_POP_LIMIT ||
            (style.includes('ally-hit-pop') &&
                document.querySelectorAll('.comic-pop.ally-hit-pop').length >= ALLY_HIT_POP_LIMIT)
        )
            return;
        if (volley) {
            const el = document.createElement('div');
            el.className = `comic-pop ${style}`;
            el.style.color = color;
            el.style.fontSize = size;
            el.textContent = text;
            document.body.appendChild(el);
            volleyNumbers.add(el, volley, Number.parseFloat(size), volleyNumberClock());
            return el;
        }
        const p = worldPos.clone();
        p.y += 2.0;
        p.project(camera);
        const x = (p.x * 0.5 + 0.5) * window.innerWidth;
        const y = (-(p.y * 0.5) + 0.5) * window.innerHeight;

        const el = document.createElement('div');
        el.className = style ? `comic-pop ${style}` : 'comic-pop';
        el.style.left = `${style === 'seed-burst-pop' ? clamp(x, 65, window.innerWidth - 65) : x}px`;
        if (style === 'dodge-pop' && x < 86) el.style.setProperty('--dodge-x', '14px');
        el.style.top = `${y}px`;
        el.style.color = color;
        el.style.fontSize = size;
        el.textContent = text;
        document.body.appendChild(el);
        setTimeout(() => el.remove(), style === 'dodge-pop' ? 380 : 720);
        return el;
    }

    static resetRaidComicText(continueBossHits, fadeMs) {
        const selector = continueBossHits ? '.comic-pop:not([data-rollback-fading])' : '.comic-pop';
        for (const pop of document.querySelectorAll(selector)) {
            if (!continueBossHits || !pop.classList.contains('boss-hit-pop')) {
                pop.remove();
            } else {
                pop.dataset.rollbackFading = '1';
                const fade = pop.animate([{ opacity: 0 }], {
                    duration: fadeMs,
                    fill: 'forwards',
                });
                fade.onfinish = () => pop.remove();
            }
        }
    }
}
export function createRaidComicText(options) {
    const owner = new RaidComicText(options);
    return owner.spawnComicText.bind(owner);
}
export const resetRaidComicText = RaidComicText.resetRaidComicText;

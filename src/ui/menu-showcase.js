export class MenuShowcase {
    #ports;
    #demoFrame = null;
    #reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    constructor(options) {
        this.#ports = options;
    }
    #notice(state, cue) {
        document
            .getElementById('home-hero')
            ?.dispatchEvent(new CustomEvent('demo-state', { detail: { state, cue } }));
    }
    sync() {
        const { routeNow, hasPendingEntry, isDisabled } = this.#ports;
        if (this.#demoFrame) {
            this.#demoFrame.remove();
            this.#demoFrame = null;
        }
        const hero = document.getElementById('home-hero');
        if (!hero) return;
        if (
            routeNow() !== '/' ||
            hasPendingEntry() ||
            document.hidden ||
            isDisabled() ||
            hero.dataset.play === 'off' ||
            (this.#reducedMotion.matches && hero.dataset.play !== 'on')
        )
            return this.#notice('still');
        this.#notice('loading');
        const u = new URL(location.href);
        u.search = '?preview=1&clean=1';
        if (hero.hasAttribute('data-guided')) u.searchParams.set('guide', '1');
        u.searchParams.set('tier', hero.dataset.tier);
        u.searchParams.set('look', hero.dataset.look);
        u.hash = '';
        this.#demoFrame = document.createElement('iframe');
        this.#demoFrame.title = '소울모리 전투 자동 시연';
        this.#demoFrame.tabIndex = -1;
        this.#demoFrame.setAttribute('aria-hidden', 'true');
        this.#demoFrame.src = u.href;
        this.#demoFrame.style.visibility = 'hidden';
        hero.prepend(this.#demoFrame);
    }

    get hasFrame() {
        return Boolean(this.#demoFrame);
    }
    clear() {
        if (this.#demoFrame) this.#demoFrame.remove();
        this.#demoFrame = null;
    }
    bind(signal) {
        window.addEventListener(
            'message',
            (event) => {
                if (
                    !this.#demoFrame ||
                    event.source !== this.#demoFrame.contentWindow ||
                    event.origin !== location.origin
                )
                    return;
                const type = event.data?.type;
                if (type === 'soulmori-demo-ready') {
                    this.#demoFrame.style.visibility = 'visible';
                    this.#notice('playing');
                } else if (type === 'soulmori-demo-cue') {
                    this.#notice('cue', event.data.cue);
                } else if (type === 'soulmori-demo-loading') {
                    this.#demoFrame.style.visibility = 'hidden';
                    this.#notice('loading');
                } else if (type === 'soulmori-demo-failed') {
                    this.#demoFrame.remove();
                    this.#demoFrame = null;
                    this.#notice('failed');
                }
            },
            { signal },
        );
        const sync = this.sync.bind(this);
        document.addEventListener('visibilitychange', sync, { signal });
        this.#reducedMotion.addEventListener('change', sync, { signal });
    }
}

export function createMenuShowcase(options) {
    const owner = new MenuShowcase(options);
    return {
        sync: owner.sync.bind(owner),
        get hasFrame() {
            return owner.hasFrame;
        },
        clear: owner.clear.bind(owner),
        bind: owner.bind.bind(owner),
    };
}

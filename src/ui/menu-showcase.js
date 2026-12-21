export function createMenuShowcase({ routeNow, hasPendingEntry, isDisabled }) {
    let demoFrame = null;
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    function notice(state, cue) {
        document
            .getElementById('home-hero')
            ?.dispatchEvent(new CustomEvent('demo-state', { detail: { state, cue } }));
    }
    function syncDemo() {
        if (demoFrame) {
            demoFrame.remove();
            demoFrame = null;
        }
        const hero = document.getElementById('home-hero');
        if (!hero) return;
        if (
            routeNow() !== '/' ||
            hasPendingEntry() ||
            document.hidden ||
            isDisabled() ||
            hero.dataset.play === 'off' ||
            (reducedMotion.matches && hero.dataset.play !== 'on')
        )
            return notice('still');
        notice('loading');
        const u = new URL(location.href);
        u.search = '?preview=1&clean=1';
        if (hero.hasAttribute('data-guided')) u.searchParams.set('guide', '1');
        u.searchParams.set('tier', hero.dataset.tier);
        u.searchParams.set('look', hero.dataset.look);
        u.hash = '';
        demoFrame = document.createElement('iframe');
        demoFrame.title = '소울모리 전투 자동 시연';
        demoFrame.tabIndex = -1;
        demoFrame.setAttribute('aria-hidden', 'true');
        demoFrame.src = u.href;
        demoFrame.style.visibility = 'hidden';
        hero.prepend(demoFrame);
    }

    return {
        sync: syncDemo,
        get hasFrame() {
            return Boolean(demoFrame);
        },
        clear() {
            if (demoFrame) demoFrame.remove();
            demoFrame = null;
        },
        bind(signal) {
            window.addEventListener(
                'message',
                (event) => {
                    if (
                        !demoFrame ||
                        event.source !== demoFrame.contentWindow ||
                        event.origin !== location.origin
                    )
                        return;
                    const type = event.data?.type;
                    if (type === 'soulmori-demo-ready') {
                        demoFrame.style.visibility = 'visible';
                        notice('playing');
                    } else if (type === 'soulmori-demo-cue') {
                        notice('cue', event.data.cue);
                    } else if (type === 'soulmori-demo-loading') {
                        demoFrame.style.visibility = 'hidden';
                        notice('loading');
                    } else if (type === 'soulmori-demo-failed') {
                        demoFrame.remove();
                        demoFrame = null;
                        notice('failed');
                    }
                },
                { signal },
            );
            document.addEventListener('visibilitychange', syncDemo, { signal });
            reducedMotion.addEventListener('change', syncDemo, { signal });
        },
    };
}

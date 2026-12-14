export function createMenuShowcase({ routeNow, hasPendingEntry, isDisabled }) {
    let demoFrame = null;
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    function syncDemo() {
        if (demoFrame) {
            demoFrame.remove();
            demoFrame = null;
        }
        if (
            routeNow() !== '/' ||
            hasPendingEntry() ||
            document.hidden ||
            isDisabled() ||
            reducedMotion.matches
        )
            return;
        const hero = document.getElementById('home-hero');
        if (!hero) return;
        const u = new URL(location.href);
        u.search = '?preview=1&clean=1';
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
        bind() {
            window.addEventListener('message', (event) => {
                if (!demoFrame || event.source !== demoFrame.contentWindow) return;
                if (event.data?.type === 'soulmori-demo-ready')
                    demoFrame.style.visibility = 'visible';
                else if (event.data?.type === 'soulmori-demo-loading')
                    demoFrame.style.visibility = 'hidden';
                else if (event.data?.type === 'soulmori-demo-failed') {
                    demoFrame.remove();
                    demoFrame = null;
                }
            });
            document.addEventListener('visibilitychange', syncDemo);
            reducedMotion.addEventListener('change', syncDemo);
        },
    };
}

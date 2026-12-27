// Route only the loopback QA pages. No source rewrite reaches a shipped build.
const paintGuard = 'if (online.ready && this.#pacer.accept(now) && !paintFinale(now))';
const inlineGuard = 'if (!online.ready || !paintOnline.accept(now))';
const rafPaths = new Set([
    '/src/raid/raid-online-frames.js',
    '/src/raid/mount-raid.js',
    '/src/raid/start-projected-raid.js',
    '/src/raid/projected-raid-events.js',
]);
const warmPaths = new Set([
    '/src/raid/raid-launch.js',
    '/src/raid/start-projected-raid.js',
    '/src/raid/raid-mount-network.js',
    '/src/raid/raid-online-lobby.js',
    '/src/raid/mount-raid.js',
]);

export async function isolateMixedRendering(page, origin) {
    let paintIsolated = false;
    const localOrigin = new URL(origin).origin;
    await page.route(
        (url) =>
            url.origin === localOrigin &&
            (rafPaths.has(url.pathname) || warmPaths.has(url.pathname)),
        async (route) => {
            const response = await route.fetch();
            if (!response.ok()) {
                await route.fulfill({ response });
                return;
            }
            const { pathname } = new URL(route.request().url());
            let source = await response.text();
            if (rafPaths.has(pathname) && source.includes(paintGuard)) {
                source = source.replace(paintGuard, 'if (false)');
                paintIsolated = true;
            }
            if (pathname === '/src/raid/mount-raid.js' && source.includes(inlineGuard)) {
                source = source.replace(inlineGuard, 'if (true)');
                paintIsolated = true;
            }
            if (
                pathname === '/src/raid/projected-raid-events.js' &&
                source.includes('if (this.#pacer.accept(now))')
            ) {
                source = source.replace('if (this.#pacer.accept(now))', 'if (false)');
                paintIsolated = true;
            }
            if (pathname === '/src/raid/start-projected-raid.js') {
                source = source.replace('await stage.painting.warm();', 'await Promise.resolve();');
            }
            // Keep the real UI, socket, commands, and fixed-tick simulation; avoid GPU
            // pipeline warm-up and painting in the two-client deterministic comparison.
            if (warmPaths.has(pathname)) {
                source = source.replace(
                    /await (?:new RaidOverlayPreparation\([^;\n]*?\)\.prepareRaidOverlay|prepareRaidOverlay|waitForGpu|prepareRaidGraphics)\([^;\n]*\);/gu,
                    'await Promise.resolve();',
                );
            }
            await route.fulfill({ response, body: source });
        },
    );
    return () => {
        if (!paintIsolated) throw Error('Selected build lacks a known Soulmori QA painting hook');
    };
}

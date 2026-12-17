// Route only the loopback QA pages. No source rewrite reaches a shipped build.
const paintGuard = 'if (online.ready && paintOnline.accept(now) && !paintFinale(now))';
const inlineGuard = 'if (!online.ready || !paintOnline.accept(now))';
const rafPaths = new Set([
    '/src/raid/raid-online-frames.js',
    '/src/raid/mount-raid.js',
    '/src/raid/start-projected-raid.js',
]);
const warmPaths = new Set([
    '/src/raid/raid-launch.js',
    '/src/raid/start-projected-raid.js',
    '/src/raid/raid-mount-network.js',
    '/src/raid/raid-online-lobby.js',
    '/src/raid/mount-raid.js',
]);

export function isolateQaSource(pathname, original, enabled = 'true', keepDiagnostics = false) {
    let source = original;
    let isolated = false;
    if (rafPaths.has(pathname) && source.includes(paintGuard)) {
        source = source.replace(paintGuard, paintGuard.replace('if (', `if (!(${enabled}) && `));
        isolated = true;
    }
    if (pathname === '/src/raid/mount-raid.js' && source.includes(inlineGuard)) {
        source = source.replace(inlineGuard, inlineGuard.replace('if (', `if ((${enabled}) || `));
        isolated = true;
    }
    if (
        pathname === '/src/raid/start-projected-raid.js' &&
        source.includes('if (paint.accept(now))')
    ) {
        const draw = 'painting.draw(now, prev == null ? 0 : Math.min(0.05, (now - prev) / 1000));';
        if (keepDiagnostics && !source.includes(draw)) throw Error('Missing isolated draw seam');
        const paintSource = keepDiagnostics
            ? source.replace(draw, `if (!(${enabled})) ${draw}`)
            : source.replace('if (paint.accept(now))', `if (!(${enabled}) && paint.accept(now))`);
        source = paintSource.replace(
            'await stage.painting.warm();',
            `await ((${enabled}) ? undefined : stage.painting.warm());`,
        );
        isolated = true;
    }
    if (warmPaths.has(pathname)) {
        source = source.replace(
            /await ((?:prepareRaidOverlay|waitForGpu|prepareRaidGraphics)\([^;\n]*\));/gu,
            (_, call) => `await ((${enabled}) ? undefined : ${call});`,
        );
    }
    return { source, isolated };
}

export const qaPresentationPaths = [...new Set([...rafPaths, ...warmPaths])];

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
            const { source, isolated } = isolateQaSource(pathname, await response.text());
            paintIsolated ||= isolated;
            await route.fulfill({ response, body: source });
        },
    );
    return () => {
        if (!paintIsolated) throw Error('Selected build lacks a known Soulmori QA painting hook');
    };
}

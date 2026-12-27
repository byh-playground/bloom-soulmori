import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { isolateMixedRendering } from '../scripts/qa-multiplayer-paint.mjs';

test('QA isolates only loopback painting using exact current worker and legacy inline source hooks', async () => {
    let shouldRoute, intercept;
    const origin = 'http://127.0.0.1:8123';
    const check = await isolateMixedRendering(
        {
            route(match, handler) {
                shouldRoute = match;
                intercept = handler;
            },
        },
        origin,
    );
    assert.throws(check, /known Soulmori QA/);
    const replacements = new Map();
    for (const path of [
        '/src/raid/projected-raid-events.js',
        '/src/raid/start-projected-raid.js',
        '/src/raid/raid-online-frames.js',
        '/src/raid/mount-raid.js',
    ]) {
        const url = new URL(path, origin);
        assert.ok(shouldRoute(url));
        assert.equal(shouldRoute(new URL(path, 'https://example.com')), false);
        const source = await readFile(new URL('..' + path, import.meta.url), 'utf8');
        await intercept({
            fetch: async () => ({ ok: () => true, text: async () => source }),
            request: () => ({ url: () => url.href }),
            fulfill: async ({ body }) => replacements.set(path, body),
        });
    }
    assert.doesNotThrow(check);
    const worker = replacements.get('/src/raid/projected-raid-events.js');
    assert.match(worker, /if \(false\)/);
    assert.match(worker, /host\.readFrame/);
    assert.match(worker, /state\.flushFeedback/);
    assert.match(worker, /requestAnimationFrame\(this\.#boundFrame\)/);
    const start = replacements.get('/src/raid/start-projected-raid.js');
    assert.doesNotMatch(start, /await stage\.painting\.warm\(\);/);
    assert.match(start, /send\(\{ type: 'open' \}\)/);
    const online = replacements.get('/src/raid/raid-online-frames.js');
    assert.match(online, /if \(false\)/);
    assert.match(online, /online\.advance\(now/);
    const inline = replacements.get('/src/raid/mount-raid.js');
    assert.ok(inline.length > 0);
});

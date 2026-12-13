// node scripts/smoke-gpu-ready.mjs. Each route gets a fresh Chrome process
// and profile. Measure CPU-side submission intervals, not GPU execution time.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { startLocalRelay } from '../server/local.js';

// Use --online-runs=3 to report repeated cold online starts without a solo run.
const repeatOption = process.argv.find((arg) => arg.startsWith('--online-runs='));
const onlineRuns = repeatOption ? Number(repeatOption.split('=')[1]) : 1;
assert.ok(Number.isSafeInteger(onlineRuns) && onlineRuns >= 1 && onlineRuns <= 20);
const sampleMs = 7000;
const relay = await startLocalRelay({ port: 0 });
const health = relay.url + '/health';

function instrument() {
    // Exclude the home showcase iframe. Its context is not the player's raid.
    if (window !== top) return;
    const trace = { ready: null, frames: [], programs: [], fenceAt: null };
    window.raidGpuTrace = trace;
    let loading,
        frame = 0,
        frameStart = 0,
        gl;
    const begin = () => {
        frame++;
        frameStart = performance.now();
        requestAnimationFrame(begin);
    };
    requestAnimationFrame(begin);
    function checkReady() {
        loading ??= document.getElementById('loading');
        if (loading?.hidden && trace.ready === null) trace.ready = performance.now();
    }
    document.addEventListener('DOMContentLoaded', () => {
        loading = document.getElementById('loading');
        if (loading)
            new MutationObserver(checkReady).observe(loading, {
                attributes: true,
                attributeFilter: ['hidden'],
            });
        checkReady();
    });
    // Never force compilation or flush the driver while sampling. Observe
    // only the calls made by the existing renderer.
    for (const key of [
        'linkProgram',
        'getProgramInfoLog',
        'clientWaitSync',
        'drawArrays',
        'drawElements',
        'drawArraysInstanced',
        'drawElementsInstanced',
    ]) {
        const original = WebGL2RenderingContext.prototype[key];
        const draw = key.startsWith('draw');
        WebGL2RenderingContext.prototype[key] = function (...args) {
            if (!gl && this.canvas.parentElement?.id === 'canvas-container') gl = this;
            if (this !== gl) return original.apply(this, args);
            if (draw) {
                let batch = trace.frames.at(-1);
                if (batch?.frame !== frame) {
                    checkReady();
                    batch = { frame, frameStart, at: performance.now(), draws: 0 };
                    trace.frames.push(batch);
                }
                batch.draws++;
                return original.apply(this, args);
            }
            checkReady();
            const at = performance.now();
            const result = original.apply(this, args);
            if (key === 'clientWaitSync') {
                if (result === gl.ALREADY_SIGNALED || result === gl.CONDITION_SATISFIED)
                    trace.fenceAt = performance.now();
                return result;
            }
            trace.programs.push({ key, at, ms: performance.now() - at });
            return result;
        };
    }
}

const round = (n) => Math.round(n * 100) / 100;
function distribution(values) {
    const sorted = [...values].sort((a, b) => a - b);
    const percentile = (p) => round(sorted[Math.ceil(sorted.length * p) - 1]);
    return {
        p50: percentile(0.5),
        p95: percentile(0.95),
        p99: percentile(0.99),
        max: percentile(1),
    };
}

function report(mode, { ready, programs, frames, gpu, stats, online, fenceAt }) {
    const live = frames.filter((f) => f.at >= ready && f.at < ready + sampleMs);
    assert.ok(live.length > 1, 'No live WebGL2 draws');
    const intervals = live.slice(1).map((f, i) => f.at - live[i].at);
    const gaps = [];
    intervals.forEach((ms, i) => {
        if (ms < 40) return;
        const at = live[i].at;
        const blocked = programs.filter((p) => p.at >= at && p.at < at + ms);
        gaps.push({
            at: round(at - ready),
            ms: round(ms),
            // Split delayed rAF delivery from the work before the next WebGL draw.
            rafIntervalMs: round(live[i + 1].frameStart - live[i].frameStart),
            beforeDrawMs: round(live[i + 1].at - live[i + 1].frameStart),
            programMs: round(blocked.reduce((sum, e) => sum + e.ms, 0)),
        });
    });
    const calls = {};
    for (const name of ['linkProgram', 'getProgramInfoLog']) {
        const list = programs.filter((p) => p.key === name);
        const measure = (entries) => ({
            count: entries.length,
            totalMs: round(entries.reduce((sum, p) => sum + p.ms, 0)),
            maxMs: round(Math.max(0, ...entries.map((p) => p.ms))),
        });
        calls[name] = {
            loading: measure(list.filter((p) => p.at < ready)),
            play: measure(list.filter((p) => p.at >= ready && p.at < ready + sampleMs)),
        };
    }
    assert.doesNotMatch(gpu, /swiftshader|llvmpipe/i);
    assert.equal(online, mode === 'online');
    const result = {
        mode,
        gpu,
        loadingMs: round(ready),
        fenceBeforeReadyMs: fenceAt === null ? null : round(ready - fenceAt),
        firstDrawAfterReadyMs: round(live[0].at - ready),
        sampleMs,
        frames: live.length,
        frameMs: distribution(intervals),
        draws: distribution(live.map((f) => f.draws)),
        gaps,
        calls,
        stats: stats.split('\n')[1],
    };
    console.log(JSON.stringify(result));
    return result;
}

async function run(mode) {
    const browser = await chromium.launch({
        channel: 'chrome',
        args: [
            '--use-angle=d3d11',
            '--enable-gpu',
            '--ignore-gpu-blocklist',
            '--disable-gpu-shader-disk-cache',
        ],
    });
    try {
        const page = await browser.newPage({ viewport: { width: 960, height: 640 } });
        const errors = [];
        page.on('pageerror', (error) => errors.push(error.stack || error.message));
        await page.addInitScript(instrument);
        for (const icon of ['/favicon.ico', '/pwa/icon-192.png'])
            await page.route(relay.url + icon, (route) =>
                route.fulfill({ path: join(import.meta.dirname, '../pwa/icon-192.png') }),
            );
        const query = new URLSearchParams({ debug: 1, relay: health });
        if (mode === 'R4') {
            query.set('scene', 'R4');
            query.set('tier', 1);
        }
        await page.goto(relay.url + '/?' + query);
        if (mode === 'online') await page.locator('.main-play').click();
        await page.waitForFunction(
            (ms) => {
                const t = window.raidGpuTrace;
                return (
                    t?.ready != null &&
                    window.__soulmoriMotion?.()?.simTick > 0 &&
                    performance.now() - t.ready >= ms
                );
            },
            sampleMs,
            { timeout: 35000 },
        );
        const trace = await page.evaluate(() => {
            const ctx = document.querySelector('#canvas-container canvas').getContext('webgl2');
            const gpu = ctx.getParameter(
                ctx.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL,
            );
            return {
                ...window.raidGpuTrace,
                gpu,
                stats: document.getElementById('debug-stats').textContent,
                online: Boolean(window.__soulmoriOnline?.ready),
            };
        });
        console.log(browser.version());
        const result = report(mode, trace);
        assert.deepEqual(errors, []);
        return result;
    } finally {
        await browser.close();
    }
}

try {
    // Emit both reports before checking for missed first-use shader work.
    const results = repeatOption ? [] : [await run('R4')];
    for (let i = 0; i < onlineRuns; i++) results.push(await run('online'));
    if (repeatOption) {
        console.log('Online cold starts', {
            runs: onlineRuns,
            worstFrameMs: distribution(results.map((r) => r.frameMs.max)),
            gapsOver40ms: results.map((r) => r.gaps.length),
        });
    }
    for (const { mode, calls, fenceBeforeReadyMs } of results) {
        assert.ok(
            fenceBeforeReadyMs !== null && fenceBeforeReadyMs >= 0,
            mode + ': missing GPU completion before play',
        );
        for (const [name, phases] of Object.entries(calls)) {
            assert.ok(phases.loading.count > 0, mode + ': no ' + name + ' calls during loading');
            assert.equal(phases.play.count, 0, mode + ': late ' + name + ' calls');
        }
    }
} finally {
    await relay.close();
}

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { startLocalRelay } from '../server/local.js';
import { isolateMixedRendering } from './qa-multiplayer-paint.mjs';

const {
    SOUL_QA_ROLE: role,
    SOUL_QA_MODE: mode,
    SOUL_QA_HEALTH,
    SOUL_QA_RENDEZVOUS_HOST,
    CHROME_EXECUTABLE_PATH,
    SOUL_QA_NATIVE_GPU,
} = process.env;
assert.ok(['owner', 'guest'].includes(role) && ['star', 'mesh'].includes(mode));
const health = new URL(SOUL_QA_HEALTH);
assert.ok(
    health.protocol === 'https:' &&
        health.hostname === SOUL_QA_RENDEZVOUS_HOST &&
        !health.username &&
        !health.password &&
        !health.search &&
        !health.hash &&
        /\/health$/.test(health.pathname),
);
assert.notEqual(
    health.hostname,
    'bloom-soulmori-gamekit.byh-playground.workers.dev',
    'This diagnostic may never use the production room',
);
assert.notEqual(health.hostname, 'bloom-soulmori.byh-playground.workers.dev');
const liveMs = Number(process.env.SOUL_QA_ACTIVE_CAP_MS ?? 90000);
assert.ok(liveMs >= 5000 && liveMs <= 90000);
const sameClock = process.env.SOUL_QA_SAME_CLOCK !== '0';
const render = process.env.SOUL_QA_RENDER ? process.env.SOUL_QA_RENDER === '1' : role === 'owner';
const nativeGpu = render && SOUL_QA_NATIVE_GPU === '1';
const site = await startLocalRelay({ port: 0 });
const trace = [];
const clock = 'performance.timeOrigin + performance.now()';
const log = (stage, fields = {}) => console.log(JSON.stringify({ stage, role, mode, ...fields }));
const time = (row) => typeof row.at === 'number' && Number.isFinite(row.at);
const expectedSeatCount = 2;
let browser;

function describe(a) {
    const v = [...a].filter(Number.isFinite).sort((x, y) => x - y);
    const q = (p) => v[Math.ceil(v.length * p) - 1] ?? null;
    return { n: v.length, p50: q(0.5), p95: q(0.95), p99: q(0.99), max: q(1) };
}
function ordered(value) {
    if (Array.isArray(value)) return '[' + value.map(ordered).join(',') + ']';
    if (value && typeof value === 'object')
        return (
            '{' +
            Object.keys(value)
                .sort()
                .map((k) => JSON.stringify(k) + ':' + ordered(value[k]))
                .join(',') +
            '}'
        );
    return JSON.stringify(value);
}
function hash(state) {
    return createHash('sha256').update(ordered(state)).digest('hex');
}
function replaceOne(code, marker, replacement) {
    assert.ok(code.includes(marker), 'QA source marker is missing: ' + marker.slice(0, 60));
    return code.replace(marker, replacement);
}
function traceModule(context, origin, file, transform) {
    return context.route(origin + '/src/raid/' + file, async (route) => {
        const response = await route.fetch();
        await route.fulfill({ response, body: transform(await response.text()) });
    });
}
async function waitFor(read, description, timeoutMs = 90000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        const result = await read();
        if (result) return result;
        await delay(120);
    }
    throw Error('Timed out: ' + description);
}
function traceFrom(page, ws) {
    page.on('console', (message) => {
        const content = message.text();
        if (content.startsWith('SOULSPLIT ')) trace.push(JSON.parse(content.slice(10)));
    });
    page.on('websocket', (socket) => {
        const url = new URL(socket.url());
        if (url.hostname !== health.hostname) return;
        const row = { name: url.searchParams.get('browserStar') ?? 'relay', close: false };
        ws.push(row);
        socket.on('close', () => {
            row.close = true;
        });
    });
}

async function prepare(context) {
    await context.addInitScript(() => {
        globalThis.__splitPcs = [];
        globalThis.__splitDraws = [];
        const Native = globalThis.RTCPeerConnection;
        globalThis.RTCPeerConnection = new Proxy(Native, {
            construct(target, args, newTarget) {
                const pc = Reflect.construct(target, args, newTarget);
                globalThis.__splitPcs.push(pc);
                return pc;
            },
        });
    });

    const prefix = 'SOULSPLIT ';
    await traceModule(context, site.url, 'relay/relay-core.js', (source) => {
        const marker = 'this.#seed = crypto.getRandomValues(new Uint32Array(1))[0];';
        let code = replaceOne(source, marker, 'this.#seed = 271828;');
        if (sameClock && mode === 'star') {
            const pong = "type: 'pong',\n                        at: message.at,";
            code = replaceOne(
                code,
                pong,
                pong +
                    `
                ...(this.#host ? {authority:{epoch:this.#host.group.epoch, tick:this.#host.nextTick}} : {}),
            `,
            );
        }
        return code;
    });
    await traceModule(context, site.url, 'online-client.js', (source) => {
        const step =
            'if (this.#world.confirmedBoundary > before && this.#confirmBoundary()) return count;';
        const dispatch =
            'if (!this.#world.submitLocal(next, payload, this.#input.submit)) return false;';
        const group = '#bootReplica(message) {';
        if (sameClock && mode === 'star') {
            const socket = 'socket: this.#socket,\n            group: message.group,';
            source = replaceOne(
                source,
                socket,
                'socket: {meshClock:true},\n            group: message.group,',
            );
        }
        let code = replaceOne(
            source,
            group,
            group +
                `
          console.debug('${prefix}' + JSON.stringify({kind:'session', id:this.#localId, group:message.group.id,
              epoch: message.group.epoch, at:${clock}}));
        `,
        );
        code = replaceOne(
            code,
            dispatch,
            `
          if (!this.#world.submitLocal(next, payload, (sequence, data, tick) => {
              const sent = this.#input.submit(sequence,data,tick);
              if(sent)console.debug('${prefix}' + JSON.stringify({kind:'local-dispatch', sequence, tick, edge:data[2], at:${clock}}));
              return sent;
          })) return false;
        `,
        );
        return replaceOne(
            code,
            step,
            `
          const recorded = performance.now();
          if(recorded >= (globalThis.__splitNext ?? -Infinity)) {
              globalThis.__splitNext = recorded + 50;
              console.debug('${prefix}' + JSON.stringify({kind:'queue', backlog: this.#replica.sealedThrough-this.#replica.tick, at:${clock}}));
          }
          ${step}
        `,
        );
    });
    await traceModule(context, site.url, 'online-replica.js', (source) => {
        const step = 'membership: membership.get(tick) ?? [],\n                });';
        let code = replaceOne(
            source,
            step,
            step +
                `
          const seen = globalThis.__splitFirst ??= new Set();
          for(const row of commands) {
              const key = row.playerId+':'+row.sequence;
              if(seen.has(key))continue;
              seen.add(key);
              if(row.playerId === localPlayerId) console.debug('${prefix}' + JSON.stringify({
                  kind:'local-apply', sequence:row.sequence, tick, predicted, resimulating, at:${clock}}));
          }
        `,
        );
        const event = 'onEvent(event) {';
        return replaceOne(
            code,
            event,
            event +
                `
          if(event.type === 'rollback') globalThis.__splitReplayStart = performance.now();
          if(event.type === 'reconciled') console.debug('${prefix}' + JSON.stringify({
              kind:'rollback', depth:event.target-event.from, cpu:performance.now()-(globalThis.__splitReplayStart ?? performance.now()), at:${clock}}));
        `,
        );
    });
    await traceModule(context, site.url, 'raid-worker-runtime.js', (source) => {
        const marker = 'if (visibility.hidden) effects.length = 0;';
        return replaceOne(
            source,
            marker,
            marker +
                `
          const now = performance.now();
          if(now >= (globalThis.__splitSceneAt ?? -Infinity)) {
              globalThis.__splitSceneAt = now + 250;
              const dungeon = world.dungeon.dungeon;
              console.debug('${prefix}' + JSON.stringify({kind:'combat', room:dungeon.roomKey, depth:dungeon.depth,
                  live:dungeon.activeMobs, remaining:dungeon.remaining, trap:dungeon.trap, tick:online.tick, at:${clock}}));
          }
        `,
        );
    });
    if (render)
        await traceModule(context, site.url, 'start-projected-raid.js', (source) =>
            replaceOne(
                source,
                'prev = now;',
                `
          globalThis.__splitDraws.push({at:${clock}, projected:clock.simTick});
          prev = now;
        `,
            ),
        );
}

async function rtcSummary(page) {
    return page.evaluate(async () =>
        Promise.all(
            globalThis.__splitPcs.map(async (pc) => {
                const set = await pc.getStats();
                const rows = [...set.values()];
                const chosen = rows.find(
                    (r) => r.type === 'transport' && r.selectedCandidatePairId,
                );
                const pair = chosen
                    ? set.get(chosen.selectedCandidatePairId)
                    : rows.find(
                          (r) =>
                              r.type === 'candidate-pair' && r.state === 'succeeded' && r.nominated,
                      );
                if (!pair) return { connected: pc.connectionState === 'connected', selected: null };
                const addrType = (id) => {
                    const x = set.get(id);
                    return x
                        ? {
                              type: x.candidateType,
                              protocol: x.protocol,
                              relayProtocol: x.relayProtocol ?? null,
                          }
                        : null;
                };
                return {
                    connected: pc.connectionState === 'connected',
                    selected: {
                        local: addrType(pair.localCandidateId),
                        remote: addrType(pair.remoteCandidateId),
                    },
                    rttMs: Number.isFinite(pair.currentRoundTripTime)
                        ? pair.currentRoundTripTime * 1000
                        : null,
                    bytesSent: pair.bytesSent ?? null,
                    bytesReceived: pair.bytesReceived ?? null,
                };
            }),
        ),
    );
}

async function checkpoint(page, minTick) {
    const tick = Math.ceil(minTick / 6) * 6;
    for (let retry = 0; retry < 4; retry++) {
        const at = tick + retry * 6;
        const snapshot = await page.evaluate(
            (boundary) => window.__soulmoriWorkerView.capture(boundary),
            at,
        );
        if (snapshot?.tick === at && snapshot.state) return snapshot;
    }
    throw Error('Common-grid checkpoint unavailable');
}

async function centerTowardDoor(page) {
    for (let attempt = 0; attempt < 80; attempt++) {
        const current = trace.findLast((row) => row.kind === 'combat');
        if (current?.room === 187 && current.live > 0 && current.trap) return;
        if (current && current.depth > 1) throw Error('Wrong initial chamber');
        if (!current || current.remaining > 0) {
            await delay(350);
            continue;
        }
        const player = await page.evaluate(() => window.__soulmoriWorkerView.player);
        if (!player?.position || player.phase !== 'alive') {
            await delay(200);
            continue;
        }
        const [x, , z] = player.position;
        const keys =
            x < -13.5 ? ['d', 's'] : z > 1.25 ? ['d', 'w'] : z < -1.25 ? ['a', 's'] : ['d', 's'];
        for (const key of keys) await page.keyboard.down(key);
        try {
            await delay(keys.join('') === 'ds' ? 225 : 135);
        } finally {
            for (const key of keys.toReversed()) await page.keyboard.up(key);
        }
        await delay(130);
    }
    throw Error('Actual Play could not reach east trap room');
}

try {
    browser = await chromium.launch({
        executablePath: CHROME_EXECUTABLE_PATH,
        headless: !nativeGpu,
        ...(process.env.SOUL_QA_BROWSER_PROXY
            ? { proxy: { server: process.env.SOUL_QA_BROWSER_PROXY } }
            : {}),
        args: ['--disable-renderer-backgrounding', '--disable-background-timer-throttling'],
    });
    if (nativeGpu) {
        const cdp = await browser.newBrowserCDPSession();
        const { gpu } = await cdp.send('SystemInfo.getInfo');
        const renderer = gpu.auxAttributes?.glRenderer;
        assert.ok(renderer && !/swiftshader|software|llvmpipe|basic render/i.test(renderer));
        log('gpu', { renderer });
    }
    const context = await browser.newContext({
        viewport: { width: 800, height: 590 },
        serviceWorkers: 'block',
    });
    const readinessPage = await context.newPage();
    await readinessPage.goto(health.href, { waitUntil: 'domcontentloaded', timeout: 20000 });
    const ready = JSON.parse(await readinessPage.locator('body').innerText());
    assert.equal(ready.protocol, 'soulmori-raid-16');
    assert.equal(ready.available, true);
    if (process.env.SOUL_QA_EXPECT_COMMIT)
        assert.equal(ready.commit, process.env.SOUL_QA_EXPECT_COMMIT);
    await readinessPage.close();
    await prepare(context);
    const page = await context.newPage();
    const errors = [],
        ws = [];
    traceFrom(page, ws);
    page.on('pageerror', (error) => errors.push(error.message));
    if (!render) await isolateMixedRendering(page, site.url);
    const url = new URL(site.url);
    url.searchParams.set('debug', '1');
    url.searchParams.set('preview', '0');
    url.searchParams.set('relay', health.href);
    if (mode === 'mesh') {
        url.searchParams.set('browserStar', 'mesh-preview');
        url.searchParams.set('meshClock', '1');
    }
    if (!render) url.searchParams.set('qaGraphics', '1');
    await page.goto(url.href);
    await page.locator('.main-play').click();
    await page.waitForFunction(
        () => window.__soulmoriWorkerView?.ready === true,
        {},
        { timeout: 65000 },
    );
    const joined = trace.findLast((row) => row.kind === 'session');
    assert.ok(joined);
    log('joined', { group: joined.group, epoch: joined.epoch, relay: health.origin });
    await waitFor(async () => {
        const state = await checkpoint(
            page,
            await page.evaluate(() => window.__soulmoriWorkerView.confirmedTick + 18),
        ).catch(() => null);
        if (!state) return null;
        assert.ok(
            state.state.players.length <= expectedSeatCount,
            'Unexpected player in private test room',
        );
        return state.state.players.length === expectedSeatCount ? state : null;
    }, 'exact two-seat private roster');
    const iceAtStart = await waitFor(async () => {
        const stats = await rtcSummary(page);
        return stats.some((row) => row.connected && row.selected) ? stats : null;
    }, 'selected RTC candidate pair');
    log('rtc', { selected: iceAtStart });
    if (role === 'owner') await centerTowardDoor(page);
    const start = await waitFor(
        () =>
            trace.findLast(
                (row) => row.kind === 'combat' && row.room === 187 && row.trap && row.live > 0,
            ),
        'same seeded room187, living Warden',
    );
    const warm = await checkpoint(page, start.tick + 18);
    assert.deepEqual(warm.state.dungeon.route.path, [1]);
    assert.ok(warm.state.dungeon.mobs.some(({ hp }) => hp > 0));
    log('combat-start', { room: 187, checkpoint: warm.tick, hash: hash(warm.state) });
    await page.bringToFront();
    await page.locator('#canvas-container canvas').focus();
    const begin = await page.evaluate(() => performance.timeOrigin + performance.now());
    const keys = role === 'owner' ? ['w', 'd', 's', 'a'] : ['s', 'a', 'w', 'd'];
    let i = 0;
    let terminal = null;
    const exact = [];
    let nextExact = Math.ceil((warm.tick + 36) / 120) * 120;
    let pendingExact = null;
    while (true) {
        const current = trace.findLast((row) => row.kind === 'combat');
        if (!pendingExact && current?.tick >= nextExact - 44) {
            const target = nextExact;
            nextExact += 120;
            pendingExact = page
                .evaluate((t) => window.__soulmoriWorkerView.capture(t), target)
                .then((record) => {
                    if (record?.tick === target && record.state)
                        exact.push({ tick: target, hash: hash(record.state) });
                })
                .catch(() => {})
                .finally(() => {
                    pendingExact = null;
                });
        }
        const next = trace.find(
            (row) => row.kind === 'combat' && row.at >= begin && (row.room !== 187 || !row.live),
        );
        if (next) {
            terminal = next;
            break;
        }
        if (
            (await page.evaluate(() => performance.timeOrigin + performance.now())) - begin >=
            liveMs
        )
            break;
        const key = keys[i++ % 4];
        await page.keyboard.down(key);
        try {
            await delay(100);
            await page.keyboard.press('Space');
            await delay(280);
        } finally {
            await page.keyboard.up(key);
        }
        await delay(230);
    }
    const end = await page.evaluate(() => performance.timeOrigin + performance.now());
    const latest = trace.findLast(
        (row) =>
            row.kind === 'combat' &&
            row.room === 187 &&
            row.live > 0 &&
            row.at >= begin &&
            row.at <= end,
    );
    assert.ok(latest, 'No actively fighting interval');
    // Snapped target follows selected chamber departure. The root compares hashes only if tick/group match.
    if (pendingExact) await pendingExact;
    const tail = await checkpoint(page, (terminal?.tick ?? latest.tick) + 18);
    const inWindow = ({ at }) => Number.isFinite(at) && at >= begin && at <= latest.at;
    const source = trace.filter((row) => time(row) && inWindow(row));
    const sent = new Map(
        source.filter(({ kind }) => kind === 'local-dispatch').map((row) => [row.sequence, row]),
    );
    const steps = source.filter(
        ({ kind, sequence }) => kind === 'local-apply' && sent.has(sequence),
    );
    const draw = render
        ? (await page.evaluate(() => globalThis.__splitDraws)).filter(inWindow)
        : [];
    const frames = draw.slice(1).map((row, i) => row.at - draw[i].at);
    const projected = steps.map((row) => {
        const shown = draw.find((other) => other.at >= row.at && other.projected >= row.tick + 1);
        return shown ? shown.at - sent.get(row.sequence).at : NaN;
    });
    const queue = source.filter(({ kind }) => kind === 'queue');
    const rollback = source.filter(({ kind }) => kind === 'rollback');
    log('result', {
        group: joined.group,
        epoch: joined.epoch,
        checkpoint: tail.tick,
        hash: hash(tail.state),
        room: 187,
        durationSec: (latest.at - begin) / 1000,
        localSubmitted: sent.size,
        localExecuted: steps.length,
        localDispatchToFirstApplyMs: describe(
            steps.map((row) => row.at - sent.get(row.sequence).at),
        ),
        localDispatchToDrawnProjectionMs: describe(projected),
        sceneDrawIntervalsMs: describe(frames),
        framesOver33ms: frames.filter((x) => x > 33.33).length,
        queue: describe(queue.map((row) => row.backlog)),
        rollbackDepth: describe(rollback.map((row) => row.depth)),
        rollbackWallMs: describe(rollback.map((row) => row.cpu)),
        rtc: await rtcSummary(page),
        availableRoles: tail.state.players.length,
        browserErrors: errors.length,
        signalingCloses: ws.filter((row) => row.close).length,
        clockAdaptation: sameClock || mode === 'mesh',
        graphics: nativeGpu ? 'native-hardware' : render ? 'unverified-renderer' : 'render-disabled',
        exactCheckpoints: exact,
        clockScope: 'device-local monotonic; no cross-device one-way subtraction',
    });
    assert.deepEqual(errors, []);
    assert.ok(sent.size && steps.length);
    if (nativeGpu) assert.ok(frames.length > 30, 'No reliable native scene draw samples');
    // Leave the primary connection briefly for the other device to finish its archival hash.
    await delay(4000);
} finally {
    if (browser) await browser.close();
    await site.close();
}

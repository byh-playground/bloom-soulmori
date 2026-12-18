import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { startLocalRelay } from '../server/local.js';
import { soulmoriPeer } from './qa-multiplayer-peer.mjs';

const COUNT = Number(process.env.MESH_LIVE_AB_SEATS ?? 4);
assert.ok([4, 8].includes(COUNT));
const SEED = 271828;
const SUSTAIN = process.env.MESH_LIVE_SUSTAIN === '1';
const COMBAT_GATE = process.env.MESH_LIVE_LOCK_COMBAT === '1';
const DIVERGENCE_TRACE = process.env.MESH_LIVE_DIVERGENCE_TRACE === '1';
const FIXED_FOREGROUND = process.env.MESH_LIVE_FIXED_FOREGROUND === '1';
const DRAW_HOST = process.env.MESH_LIVE_RENDER === 'host';
const NATIVE_GPU = process.env.MESH_LIVE_NATIVE_GPU === '1';
const LEG_MS = Number(process.env.MESH_LIVE_LEG_MS ?? 0);
assert.ok(Number.isFinite(LEG_MS) && LEG_MS >= 0 && LEG_MS <= 30);
const RELAY = process.env.MESH_LIVE_RELAY ?? 'http://127.0.0.1:8791';
const SITE = await startLocalRelay({ port: 0 });
const browser = await chromium.launch({
    executablePath: process.env.CHROME_EXECUTABLE_PATH,
    headless: !NATIVE_GPU,
    args: [
        ...(NATIVE_GPU ? [] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']),
        '--disable-renderer-backgrounding',
        '--disable-background-timer-throttling',
        '--disable-backgrounding-occluded-windows',
        '--allow-loopback-in-peer-connection',
        FIXED_FOREGROUND
            ? '--disable-features=WebRtcHideLocalIpsWithMdns,CalculateNativeWinOcclusion'
            : '--disable-features=WebRtcHideLocalIpsWithMdns',
    ],
});
const time = 'performance.timeOrigin + performance.now()';
async function verifyNativeGpu() {
    if (!NATIVE_GPU) return;
    let gpu;
    assert.ok(DRAW_HOST && SUSTAIN, 'Native GPU is for the sustained rendered-host run');
    const session = await browser.newBrowserCDPSession();
    gpu = (await session.send('SystemInfo.getInfo')).gpu;
    const renderer = gpu.auxAttributes?.glRenderer ?? '';
    assert.ok(
        renderer && !/swiftshader|software|llvmpipe/i.test(renderer),
        'Native run did not confirm hardware WebGL: ' + renderer,
    );
    console.log(
        JSON.stringify({
            kind: 'native-gpu',
            renderer,
            webgl: gpu.featureStatus?.webgl,
            browser: browser.version(),
        }),
    );
}

function once(source, before, after, file) {
    assert.ok(source.includes(before), 'Missing trusted fixture marker in ' + file);
    return source.replace(before, after);
}

async function traceModule(context, file, transform) {
    await context.route('**/src/raid/' + file, async (route) => {
        const response = await route.fetch();
        const body = transform(await response.text(), file);
        await route.fulfill({ response, body });
    });
}

async function prepare(context, mesh) {
    await context.route(
        (url) => ['http:', 'https:'].includes(url.protocol) && url.hostname !== '127.0.0.1',
        (route) => route.abort('blockedbyclient'),
    );
    await context.addInitScript((legMs) => {
        const send = RTCDataChannel.prototype.send;
        const tracked = new WeakSet();
        window.addEventListener(
            'keydown',
            (event) => {
                if (
                    !globalThis.__qaTrusted ||
                    !event.isTrusted ||
                    !['w', 'a', 's', 'd', ' '].includes(event.key)
                )
                    return;
                globalThis.__qaTrusted.keys++;
                if (document.hidden) globalThis.__qaTrusted.hidden++;
            },
            true,
        );
        RTCDataChannel.prototype.send = function (frame) {
            const stats = globalThis.__qaLiveOutgoing;
            const bytes = ArrayBuffer.isView(frame)
                ? new Uint8Array(frame.buffer, frame.byteOffset, frame.byteLength)
                : frame instanceof ArrayBuffer
                  ? new Uint8Array(frame)
                  : null;
            if (stats && bytes) {
                if (!tracked.has(this)) {
                    tracked.add(this);
                    this.addEventListener('close', () => {
                        globalThis.__qaChannelClose = (globalThis.__qaChannelClose ?? 0) + 1;
                    });
                }
                const labels = {
                    250: 'directInput',
                    251: 'compactSeal',
                    252: 'starWideCommand',
                    253: 'starCommand',
                    254: 'starSeal',
                };
                const lane =
                    (bytes[0] & 127) === 2 ? (labels[bytes[5]] ?? 'binaryPayload') : 'textControl';
                stats[lane] = (stats[lane] ?? 0) + bytes.length;
                const packets = (globalThis.__qaLivePackets ??= {});
                packets[lane] = (packets[lane] ?? 0) + 1;
            }
            if (!legMs) return send.call(this, frame);
            const frozen = bytes ? bytes.slice() : frame;
            setTimeout(() => {
                if (this.readyState === 'open') send.call(this, frozen);
            }, legMs);
        };
    }, LEG_MS);

    if (COMBAT_GATE)
        await traceModule(context, 'raid-worker-runtime.js', (source, file) =>
            once(
                source,
                'if (visibility.hidden) effects.length = 0;',
                `
            if (performance.now() >= (globalThis.__qaCombatAt ?? 0)) {
                globalThis.__qaCombatAt = performance.now() + 250;
                console.debug('MESHQA ' + JSON.stringify({ kind: 'live-combat',
                    at: ${time}, room: world.dungeon.dungeon.roomKey, depth: world.dungeon.dungeon.depth, trap: world.dungeon.dungeon.trap,
                    live: world.dungeon.dungeon.activeMobs, remaining: world.dungeon.dungeon.remaining,
                    boss: !world.dungeon.dungeon.active, mode: world.encounter.raid.status }));
            }
            if (visibility.hidden) effects.length = 0;
        `,
                file,
            ),
        );
    if (SUSTAIN)
        await traceModule(context, 'start-projected-raid.js', (source, file) =>
            once(
                DRAW_HOST && !NATIVE_GPU
                    ? once(
                          once(
                              source,
                              'if (paint.accept(now))',
                              'if (globalThis.__qaSteadyFrames && paint.accept(now))',
                              file,
                          ),
                          'await stage.painting.warm();',
                          'await Promise.resolve();',
                          file,
                      )
                    : source,
                'prev = now;',
                `
            if (globalThis.__qaSteadyFrames) globalThis.__qaSteadyFrames.push({
                at: ${time}, projected: clock.simTick,
            });
            prev = now;
        `,
                file,
            ),
        );
    await traceModule(context, 'relay/relay-core.js', (source, file) => {
        let next = once(
            source,
            'this.#seed = crypto.getRandomValues(new Uint32Array(1))[0];',
            'this.#seed = ' + SEED + ';',
            file,
        );
        if (!mesh) {
            const pong = "type: 'pong',\n                        at: message.at,";
            next = once(
                next,
                pong,
                pong +
                    `
                        ...(this.#host ? { authority: { epoch: this.#host.group.epoch, tick: this.#host.nextTick } } : {}),
            `,
                file,
            );
        }
        const journal = 'this.#journal.append(packet, bytes);';
        next = once(
            next,
            journal,
            journal +
                `
            const trace = globalThis.__qaLiveMeshAuthority ??= [];
            trace.push({ kind: 'seal', at: ${time}, epoch: packet.epoch,
                groupId: packet.groupId, fromTick: packet.fromTick, toTick: packet.toTick,
                commands: packet.commands.map(({ playerId, sequence, payload }, order) => ({
                    playerId, playerIndex: this.#host.playerIndex(playerId), sequence,
                    payload: [...payload], order
                })),
            });
        `,
            file,
        );
        const accepted = 'onReservedCommand: (command) => {';
        return once(
            next,
            accepted,
            accepted +
                `
            (globalThis.__qaLiveMeshAuthority ??= []).push({
                kind: 'accepted', at: ${time}, playerId: this.#host.playerIdAt(command.playerIndex),
                requestedTick: command.tick, hostNextTick: this.#host.nextTick,
                sequence: command.sequence, payload: [...command.payload],
            });
        `,
            file,
        );
    });

    await traceModule(context, 'online-client.js', (source, file) => {
        if (SUSTAIN)
            source = once(
                source,
                'if (this.#world.confirmedBoundary > before && this.#confirmBoundary()) return count;',
                `
            const at = performance.now();
            if (globalThis.__qaSteadyActive && at >= (globalThis.__qaNextSteadySample ?? -Infinity)) {
                globalThis.__qaNextSteadySample = at + 50;
                console.debug('MESHQA ' + JSON.stringify({ kind: 'advance-sample',
                    at: performance.timeOrigin + at,
                    backlog: this.#replica.sealedThrough - this.#replica.tick,
                    connected: this.#connected, ready: this.#ready }));
            }
            if (this.#world.confirmedBoundary > before && this.#confirmBoundary()) return count;
        `,
                file,
            );
        return once(
            mesh
                ? source
                : once(
                      source,
                      'socket: this.#socket,\n            group: message.group,',
                      'socket: { meshClock: true },\n            group: message.group,',
                      file,
                  ),
            'if (!this.#world.submitLocal(next, payload, this.#input.submit)) return false;',
            `
        const __record = { at: ${time}, player: this.#localId, sequence: next, edge: payload[2],
            localHead: this.#world.tick, seal: this.#replica.sealedThrough };
        const __success = this.#world.submitLocal(next, payload, (id, data, tick) => {
            const eligible = this.#input.submit(id, data, tick);
            if (eligible) globalThis.__qaSteadyActive = true;
            if (eligible) console.debug('MESHQA ' + JSON.stringify({
                ...__record, kind: 'dispatch', requestedTick: tick, payload: [...data],
            }));
            return eligible;
        });
        if (!__success) {
            console.debug('MESHQA ' + JSON.stringify({ ...__record, kind: 'not-sent' }));
            return false;
        }
        `,
            file,
        );
    });

    await traceModule(context, 'online-replica.js', (source, file) => {
        if (SUSTAIN)
            source = once(
                source,
                'onEvent(event) {',
                `
        onEvent(event) {
            if (event.type === 'rollback') globalThis.__qaRollbackStarted = performance.now();
            if (event.type === 'reconciled') {
                const at = performance.now();
                const cpu = at - (globalThis.__qaRollbackStarted ?? at);
                console.debug('MESHQA ' + JSON.stringify({ kind: 'rollback', at: performance.timeOrigin + at,
                    depth: event.target - event.from, cpu }));
                globalThis.__qaRollbackStarted = null;
            }
        `,
                file,
            );
        if (DIVERGENCE_TRACE)
            source = once(
                source,
                'onEvent(event) {',
                `
        onConfirmed({ tick, commands }) {
            const rows = commands.map(({ playerId, sequence, payload }) => [playerId, sequence, ...payload]);
            // Log canonical identity and content, not timing/projection state.
            let digest = 2166136261;
            for (const c of JSON.stringify(rows)) digest = Math.imul(digest ^ c.charCodeAt(0), 16777619);
            console.debug('MESHQA ' + JSON.stringify({kind:'confirmed-diagnostic',tick, digest: digest >>> 0, count:rows.length}));
        },
        onEvent(event) {
        `,
                file,
            );
        const marker = 'membership: membership.get(tick) ?? [],\n                });';
        return once(
            source,
            marker,
            marker +
                `
            const __seen = globalThis.__qaMeshFirstApply ??= new Set();
            for (const command of commands) {
                const key = command.playerId + ':' + command.sequence;
                if (__seen.has(key)) continue;
                __seen.add(key);
                console.debug('MESHQA ' + JSON.stringify({
                    kind: 'first-apply', at: ${time}, tick, predicted, resimulating,
                    sender: command.playerId, sequence: command.sequence,
                }));
            }
        `,
            file,
        );
    });

    await traceModule(context, 'raid-authority-edge.js', (source, file) => {
        const entry =
            'export function processAuthorityEdge(online, state, payload, sentHeld, now = performance.now()) {';
        let next = once(
            source,
            entry,
            entry +
                `
            console.debug('MESHQA ' + JSON.stringify({ kind: 'edge-intent', at: ${time}, edge: payload[2] }));
        `,
            file,
        );
        const expiry = 'if (state.hidden || now >= pending.expires) {';
        return once(
            next,
            expiry,
            expiry +
                `
            console.debug('MESHQA ' + JSON.stringify({
                kind: 'edge-expired', at: ${time}, edge: pending.payload[2],
                reason: state.hidden ? 'hidden' : 'clock-or-carrier-expired',
            }));
        `,
            file,
        );
    });
}

async function join(label, mesh) {
    const context = await browser.newContext({
        viewport: { width: 430, height: 530 },
        serviceWorkers: 'block',
    });
    const renderSeat = SUSTAIN && DRAW_HOST && label.endsWith('p0');
    await prepare(context, mesh);
    const page = await context.newPage();
    const trace = [];
    page.on('console', (event) => {
        const line = event.text();
        if (line.startsWith('MESHQA ')) trace.push(JSON.parse(line.slice(7)));
    });
    const peer = soulmoriPeer({
        page,
        label,
        origin: SITE.url,
        relay: RELAY,
        networkOnly: !renderSeat,
        fullRender: renderSeat && NATIVE_GPU,
        meshPreview: mesh,
        meshClock: mesh,
    });
    await peer.open();
    return { peer, page, context, trace, playerId: await peer.seat(), label };
}

function describe(values) {
    const sorted = values.sort((a, b) => a - b);
    const q = (p) => sorted[Math.ceil(p * sorted.length) - 1] ?? null;
    return { n: sorted.length, p50: q(0.5), p95: q(0.95), max: sorted.at(-1) ?? null };
}

function canonical(value) {
    if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
    if (value && typeof value === 'object')
        return (
            '{' +
            Object.keys(value)
                .sort()
                .map((key) => JSON.stringify(key) + ':' + canonical(value[key]))
                .join(',') +
            '}'
        );
    return JSON.stringify(value);
}

function differingFields(a, b, path = [], out = []) {
    if (out.length >= 20 || Object.is(a, b)) return out;
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object') {
        out.push({
            field: path.join('.'),
            a: typeof a === 'string' ? '<string>' : a,
            b: typeof b === 'string' ? '<string>' : b,
        });
        return out;
    }
    if (Array.isArray(a) && Array.isArray(b) && a.length !== b.length) {
        out.push({ field: [...path, 'length'].join('.'), a: a.length, b: b.length });
    }
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)]))
        differingFields(a[k], b[k], [...path, k], out);
    return out;
}
async function commonCheckpoint(peers, gate) {
    for (let attempt = 0; attempt < 4; attempt++) {
        // Exact Worker snapshots can be on their configured checkpoint grid only.
        const head = Math.max(...(await Promise.all(peers.map(({ peer }) => peer.currentTick()))));
        const tick = Math.ceil((head + 30 + attempt * 6) / 6) * 6;
        const captured = await Promise.all(peers.map(({ peer }) => peer.capture(tick)));
        if (!captured.every((row) => row?.tick === tick && row.state)) continue;
        const states = captured.map(({ state }) => JSON.stringify(state));
        const digests = captured.map(({ state }) =>
            createHash('sha256').update(canonical(state)).digest('hex'),
        );
        if (new Set(digests).size !== 1) {
            const groups = peers.map(({ label, trace }, index) => ({
                label,
                digest: digests[index],
                headPath: captured[index].state.dungeon?.route?.path,
                changes: index ? differingFields(captured[0].state, captured[index].state) : [],
                confirmedTail: trace.filter(
                    (row) =>
                        row.kind === 'confirmed-diagnostic' &&
                        row.tick >= tick - 12 &&
                        row.tick < tick,
                ),
            }));
            console.error(
                JSON.stringify({ kind: 'canonical-boundary-mismatch', gate, tick, groups }),
            );
            throw Error('Live peers disagree at the same exact canonical boundary after ' + gate);
        }
        return { tick, snapshot: states[0], hash: digests[0] };
    }
    throw new Error('Missing common exact live checkpoint');
}

const LOCKED_COMBAT_ROOM = 187; // Seed 271828, first cleared chamber's east exit -> depth-2 trap room.
async function enterSameCombat(peers) {
    const host = peers[0];
    const state = () => host.trace.findLast(({ kind }) => kind === 'live-combat');
    const canvas = host.page.locator('#canvas-container canvas');
    const recent = [];
    await host.page.bringToFront();
    await canvas.focus();
    for (let attempt = 0; attempt < 65; attempt++) {
        const current = state();
        if (current?.room === LOCKED_COMBAT_ROOM && current.trap && current.live > 0)
            return current;
        if (current?.depth > 1)
            throw Error('Actual Play entered a different chamber: ' + JSON.stringify(current));
        if (!current || current.remaining > 0) {
            await delay(450);
            continue;
        }
        const player = await host.page.evaluate(() => window.__soulmoriWorkerView.player);
        if (!player?.position || player.phase !== 'alive') {
            await delay(200);
            continue;
        }
        const [x, , z] = player.position;
        // Normal in-game axes are isometric: world X=input X+Y, Z=Y-X. Use paired keys
        // for cardinal world movement. Move away from the opposite exit before aligning Z.
        const keys =
            x < -13.5 ? ['d', 's'] : z > 1.25 ? ['d', 'w'] : z < -1.25 ? ['a', 's'] : ['d', 's'];
        const dueEast = keys[0] === 'd' && keys[1] === 's';
        recent.push({ x, z, keys });
        if (recent.length > 8) recent.shift();
        for (const key of keys) await host.page.keyboard.down(key);
        try {
            await delay(dueEast ? 225 : 135);
        } finally {
            for (const key of keys.toReversed()) await host.page.keyboard.up(key);
        }
        await delay(130);
    }
    throw Error(
        'Could not reach the deterministic live trap chamber using normal controls: ' +
            JSON.stringify({ state: state(), recent }),
    );
}
async function preserveForeground(peers) {
    const dimensions = await peers[0].page.evaluate(() => ({
        w: screen.availWidth,
        h: screen.availHeight,
    }));
    const windows = new Set();
    for (const [i, peer] of peers.entries()) {
        const cdp = await peer.context.newCDPSession(peer.page);
        peer.keyboardCdp = cdp;
        await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true });
        if (NATIVE_GPU) {
            const { windowId } = await cdp.send('Browser.getWindowForTarget');
            if (windows.has(windowId))
                throw Error('Fixed-foreground input needs independently visible browser windows');
            windows.add(windowId);
            const width = Math.max(450, Math.floor(dimensions.w / 2));
            const height = Math.max(460, Math.floor(dimensions.h / 2));
            await cdp.send('Browser.setWindowBounds', {
                windowId,
                bounds: { windowState: 'normal' },
            });
            await cdp.send('Browser.setWindowBounds', {
                windowId,
                bounds: {
                    left: Math.min((i % 2) * width, Math.max(0, dimensions.w - width)),
                    top: Math.min(Math.floor(i / 2) * height, Math.max(0, dimensions.h - height)),
                    width,
                    height,
                },
            });
        }
        await peer.page.locator('#canvas-container canvas').focus();
    }
    await peers[0].page.bringToFront();
    await delay(200);
    const visible = await Promise.all(
        peers.map(({ page }) =>
            page.evaluate(() => ({
                visibility: document.visibilityState,
                focus: document.hasFocus(),
            })),
        ),
    );
    if (visible.some(({ visibility, focus }) => visibility !== 'visible' || !focus))
        throw Error(
            'Independent actual page keyboard focus/visibility failed: ' + JSON.stringify(visible),
        );
}

async function testKey(peer, kind, actual) {
    if (!FIXED_FOREGROUND) {
        if (kind === 'down') return peer.page.keyboard.down(actual);
        return peer.page.keyboard.up(actual);
    }
    const space = actual === 'Space';
    const key = space ? ' ' : actual.toLowerCase();
    const code = space ? 'Space' : 'Key' + key.toUpperCase();
    const windowsVirtualKeyCode = space ? 32 : key.toUpperCase().charCodeAt(0);
    await peer.keyboardCdp.send('Input.dispatchKeyEvent', {
        type: kind === 'down' ? 'rawKeyDown' : 'keyUp',
        key,
        code,
        windowsVirtualKeyCode,
        nativeVirtualKeyCode: windowsVirtualKeyCode,
        modifiers: 0,
    });
}

async function runLive(mesh) {
    const peers = [];
    try {
        for (let i = 0; i < COUNT; i++)
            peers.push(await join((mesh ? 'Mesh' : 'Star') + ' p' + i, mesh));
        const roster = peers.map(({ playerId }) => playerId);
        await Promise.all(peers.map(({ peer }) => peer.waitForRoster(roster)));
        const warm = await commonCheckpoint(peers, 'matched warm roster');
        const sceneGate = COMBAT_GATE ? await enterSameCombat(peers) : null;
        const start = COMBAT_GATE ? await commonCheckpoint(peers, 'verified chamber entry') : warm;
        if (COMBAT_GATE) {
            const current = JSON.parse(start.snapshot);
            assert.deepEqual(
                current.dungeon.route.path,
                [1],
                'Wrong confirmed measurement chamber',
            );
            assert.ok(
                current.dungeon.mobs.some(({ hp }) => hp > 0),
                'Combat had already cleared during the warm gate',
            );
        }
        if (FIXED_FOREGROUND) await preserveForeground(peers);
        await Promise.all(
            peers.map(({ page }) =>
                page.evaluate(() => {
                    globalThis.__qaTrusted = { keys: 0, hidden: 0 };
                    globalThis.__qaLiveOutgoing = {};
                    globalThis.__qaLivePackets = {};
                    globalThis.__qaChannelClose = 0;
                    globalThis.__qaSteadyFrames = [];
                    globalThis.__qaDrawCounterFrames = [];
                    let previous = window.__soulmoriMotion?.().renderFrame;
                    function poll() {
                        if (!globalThis.__qaDrawCounterFrames) return;
                        const count = window.__soulmoriMotion?.().renderFrame;
                        if (Number.isInteger(count) && count !== previous) {
                            globalThis.__qaDrawCounterFrames.push({
                                at: performance.timeOrigin + performance.now(),
                                projected: window.__soulmoriWorkerView?.tick ?? 0,
                            });
                        }
                        previous = count;
                        requestAnimationFrame(poll);
                    }
                    requestAnimationFrame(poll);
                }),
            ),
        );
        const begin = await peers[0].page.evaluate(
            () => performance.timeOrigin + performance.now(),
        );
        // Same ordered real key schedule for both independent live rooms. Targets are NOT forced.
        const keys = ['a', 'w', 'd', 's'];
        const phases = [];
        for (let pass = 0; pass < (SUSTAIN ? 42 : 2); pass++) {
            for (let index = 0; index < peers.length; index++) {
                const { page } = peers[index];
                const key = keys[(index + pass) % keys.length];
                if (!FIXED_FOREGROUND) {
                    await page.bringToFront();
                    await page.locator('#canvas-container canvas').focus();
                }
                await testKey(peers[index], 'down', key);
                await delay(65);
                await testKey(peers[index], 'down', 'Space');
                await testKey(peers[index], 'up', 'Space');
                await delay(170);
                await testKey(peers[index], 'up', key);
                await delay(SUSTAIN ? 320 : 90);
            }
            if (SUSTAIN && pass % 8 === 0)
                phases.push(
                    await Promise.all(
                        peers.map(({ page }) =>
                            page.evaluate(
                                () => window.__soulmoriWorkerView.player?.phase ?? 'unavailable',
                            ),
                        ),
                    ),
                );
        }
        const end = await peers[0].page.evaluate(() => performance.timeOrigin + performance.now());
        const durationSec = (end - begin) / 1000;
        if (SUSTAIN) assert.ok(durationSec >= 90, 'Insufficient steady gameplay window');
        const activity = COMBAT_GATE
            ? peers[0].trace.filter(
                  ({ kind, at }) => kind === 'live-combat' && at >= begin && at <= end,
              )
            : [];
        // Same confirmed chamber on both arms. Exclude later cleared or traversed time; no fake 90s claim.
        const firstInactive = activity.find(
            ({ room, live, mode }) => room !== LOCKED_COMBAT_ROOM || !live || mode !== 'playing',
        );
        const combatEnd = COMBAT_GATE ? (firstInactive?.at ?? activity.at(-1)?.at ?? begin) : end;
        const combatPresence = activity.filter(
            ({ at, room, live, mode }) =>
                at <= combatEnd && room === LOCKED_COMBAT_ROOM && live > 0 && mode === 'playing',
        );
        if (COMBAT_GATE)
            assert.ok(combatPresence.length > 0, 'No sampled active combat in validated chamber');
        const metricEnd = COMBAT_GATE ? combatPresence.at(-1).at : end;
        const metricSec = (metricEnd - begin) / 1000;
        const frameCapture =
            SUSTAIN && DRAW_HOST
                ? await peers[0].page.evaluate(() => ({
                      directDraws: globalThis.__qaSteadyFrames,
                      counterDraws: globalThis.__qaDrawCounterFrames,
                      finalDrawCount: window.__soulmoriMotion?.().renderFrame ?? null,
                  }))
                : null;
        const frameSource =
            frameCapture?.directDraws.length > 100 ? 'after-draw' : 'draw-count-sampled-at-rAF';
        const frameLog = (
            frameSource === 'after-draw'
                ? frameCapture.directDraws
                : (frameCapture?.counterDraws ?? [])
        ).filter(({ at }) => at >= begin && at <= metricEnd);
        if (SUSTAIN && DRAW_HOST && frameLog.length <= 100)
            console.warn(
                'Full scene throughput unmeasured: ' +
                    JSON.stringify({
                        frames: frameLog.length,
                        finalDrawCount: frameCapture.finalDrawCount,
                    }),
            );
        const networkCounts = await Promise.all(
            peers.map(({ page }) =>
                page.evaluate(() => ({
                    bytes: globalThis.__qaLiveOutgoing,
                    packets: globalThis.__qaLivePackets,
                    closes: globalThis.__qaChannelClose,
                    trusted: globalThis.__qaTrusted,
                    visible: document.visibilityState,
                })),
            ),
        );
        const outgoing = networkCounts.map((row) => row.bytes);
        const stop = await commonCheckpoint(peers, 'steady gameplay');
        const sum = (row) => Object.values(row).reduce((total, value) => total + value, 0);
        const authority = await peers[0].page.evaluate(
            () => globalThis.__qaLiveMeshAuthority ?? [],
        );
        const dispatch = peers.flatMap(({ trace }) =>
            trace.filter(({ kind, at }) => kind === 'dispatch' && at >= begin && at <= metricEnd),
        );
        const observed = new Map(
            dispatch.map((event) => [event.player + ':' + event.sequence, event]),
        );
        const accepted = authority.filter(
            (row) => row.kind === 'accepted' && observed.has(row.playerId + ':' + row.sequence),
        );
        const hostId = peers[0].playerId;
        const first = { guestGuest: [], guestHost: [], hostGuest: [] };
        for (const { playerId, trace } of peers) {
            for (const row of trace.filter(({ kind }) => kind === 'first-apply')) {
                const sent = observed.get(row.sender + ':' + row.sequence);
                if (!sent || row.sender === playerId || row.at < sent.at) continue;
                const route =
                    row.sender === hostId
                        ? 'hostGuest'
                        : playerId === hostId
                          ? 'guestHost'
                          : 'guestGuest';
                first[route].push(row.at - sent.at);
            }
        }
        const seals = authority
            .filter(
                ({ kind, fromTick, toTick }) =>
                    kind === 'seal' && fromTick >= start.tick && toTick <= stop.tick,
            )
            .map(({ at, fromTick, toTick, commands }) => ({
                fromTick,
                toTick,
                observedSealAtRelativeMs: at - begin,
                commands: commands.map((row) => ({
                    ...row,
                    dispatchAtRelativeMs: observed.has(row.playerId + ':' + row.sequence)
                        ? observed.get(row.playerId + ':' + row.sequence).at - begin
                        : null,
                })),
            }));
        assert.equal(
            seals.length,
            stop.tick - start.tick,
            'Incomplete exact tape from actual authority',
        );
        assert.ok(
            dispatch.length && accepted.length && seals.some(({ commands }) => commands.length),
        );
        await Promise.all(peers.map(({ peer }) => peer.checkErrors()));
        const clock = await Promise.all(
            peers.map(async ({ page }) => {
                await page.evaluate(() => window.__soulmoriWorkerView.requestAuthorityClock());
                await delay(100);
                return page.evaluate(() => window.__soulmoriWorkerView.authorityClock);
            }),
        );
        assert.ok(clock.every(({ usable }) => usable));
        const drawIntervals = frameLog.slice(1).map(({ at }, i) => at - frameLog[i].at);
        const drawProxy = { localHost: [], guestToHost: [] };
        if (SUSTAIN) {
            for (const row of peers[0].trace.filter(({ kind }) => kind === 'first-apply')) {
                const key = row.sender + ':' + row.sequence;
                const input = observed.get(key);
                if (!input) continue;
                const draw = frameLog.find(
                    ({ at, projected }) => at >= row.at && projected >= row.tick + 1,
                );
                if (draw)
                    drawProxy[row.sender === hostId ? 'localHost' : 'guestToHost'].push(
                        draw.at - input.at,
                    );
            }
        }
        const steadySeals = authority.filter(
            ({ kind, at }) => kind === 'seal' && at >= begin && at <= metricEnd,
        );
        const stats = (rows, key) => describe(rows.map((row) => row[key]));
        const intervals = (rows) => describe(rows.slice(1).map(({ at }, i) => at - rows[i].at));
        const steady = SUSTAIN
            ? {
                  durationSec,
                  combatOnly: COMBAT_GATE
                      ? {
                            durationSec: metricSec,
                            gate: sceneGate,
                            samples: combatPresence.length,
                            end: firstInactive ?? null,
                            room: LOCKED_COMBAT_ROOM,
                        }
                      : null,
                  scenePresenceBySample: phases,
                  scene: [start.snapshot, stop.snapshot].map((raw) => {
                      const world = JSON.parse(raw);
                      return {
                          path: world.dungeon?.route?.path,
                          liveMobs: world.dungeon?.mobs.filter(({ hp }) => hp > 0).length,
                          lootDrops: world.loot?.drops.length,
                          totalDeaths: world.players.reduce((n, p) => n + p.participant.deaths, 0),
                      };
                  }),
                  sceneDrawFrames:
                      DRAW_HOST && frameLog.length > 100
                          ? {
                                renderSeat: 'host',
                                graphics: NATIVE_GPU ? 'verified-hardware' : 'software-ci',
                                frameSource,
                                ...describe(drawIntervals),
                                p99: drawIntervals.toSorted((a, b) => a - b)[
                                    Math.ceil(drawIntervals.length * 0.99) - 1
                                ],
                                over33ms: drawIntervals.filter((value) => value > 33.33).length,
                            }
                          : null,
                  drawAfterProjectionNotPixels: Object.fromEntries(
                      Object.entries(drawProxy).map(([k, v]) => [k, describe(v)]),
                  ),
                  hostSealGapMs: intervals(steadySeals),
                  perClient: peers.map(({ label, trace }) => {
                      const advance = trace.filter(
                          ({ kind, at }) =>
                              kind === 'advance-sample' && at >= begin && at <= metricEnd,
                      );
                      const rollback = trace.filter(
                          ({ kind, at }) => kind === 'rollback' && at >= begin && at <= metricEnd,
                      );
                      return {
                          label,
                          sampledTicksBacklog: stats(advance, 'backlog'),
                          rollingBacklog: Array.from(
                              { length: Math.ceil(metricSec / 15) },
                              (_, i) =>
                                  stats(
                                      advance.filter(
                                          ({ at }) =>
                                              at - begin >= i * 15000 &&
                                              at - begin < (i + 1) * 15000,
                                      ),
                                      'backlog',
                                  ),
                          ),
                          rollbackDepth: stats(rollback, 'depth'),
                          rollbackReplayWallMs: stats(rollback, 'cpu'),
                          rollbackPerSec: rollback.length / metricSec,
                          unreadySamples: advance.filter(
                              ({ ready, connected }) => !ready || !connected,
                          ).length,
                          sampleGapMs: intervals(advance),
                      };
                  }),
              }
            : null;
        const trustedPerSeat = networkCounts.map(({ trusted, visible }) => ({
            ...trusted,
            visible,
        }));
        if (FIXED_FOREGROUND) {
            assert.ok(
                trustedPerSeat.every(
                    ({ keys, hidden, visible }) =>
                        keys >= (SUSTAIN ? 84 : 4) && hidden === 0 && visible === 'visible',
                ),
                'Some clients did not receive actual visible trusted keyboard input: ' +
                    JSON.stringify(trustedPerSeat),
            );
            assert.ok(
                roster.every((id) => accepted.some((row) => row.playerId === id)),
                'Missing accepted authority input from one or more trusted target-specific CDP guests',
            );
        }
        const analysis = {
            fixedForeground: FIXED_FOREGROUND
                ? { renderedForeground: 'host', trustedPerSeat }
                : null,
            steady,
            arm: mesh ? 'clock-adapted-mesh' : 'qa-clock-adapted-star',
            scheduledRtcLegMs: LEG_MS,
            networkScope: 'entire steady wall window (including any cleared chamber time)',
            network: networkCounts.map(({ bytes, packets, closes }) => ({
                packetsPerSec: sum(packets) / durationSec,
                bytesPerSec: sum(bytes) / durationSec,
                nativeChannelCloses: closes,
            })),
            dispatchToHostReservation: Object.fromEntries(
                ['host', 'guest'].map((role) => [
                    role,
                    describe(
                        accepted
                            .filter((row) => (row.playerId === hostId) === (role === 'host'))
                            .map(
                                (row) =>
                                    row.at - observed.get(row.playerId + ':' + row.sequence).at,
                            ),
                    ),
                ]),
            ),
            seats: COUNT,
            activation: COUNT + ' native browser/worker contexts, disabled renderer timing.',
            liveRoutes: Object.fromEntries(Object.entries(first).map(([k, v]) => [k, describe(v)])),
            perClient: peers.map(({ label, playerId, trace }) => {
                const sent = dispatch.filter(({ player }) => player === playerId);
                const edgesSent = sent.filter(({ edge }) => edge !== 0).length;
                const edgesAccepted = accepted.filter(
                    (row) => row.playerId === playerId && row.payload[2] !== 0,
                ).length;
                const count = (kind) =>
                    trace.filter((x) => x.kind === kind && x.at >= begin && x.at <= metricEnd)
                        .length;
                return {
                    label,
                    dispatched: sent.length,
                    edgesSent,
                    edgesAccepted,
                    edgeIntents: count('edge-intent'),
                    neverSentExpired: count('edge-expired'),
                    unsuccessfulOfferAttempts: count('not-sent'),
                    requestedAheadOfLocalHead: describe(
                        sent.map((x) => x.requestedTick - x.localHead),
                    ),
                    requestedAheadOfLastSeal: describe(sent.map((x) => x.requestedTick - x.seal)),
                };
            }),
            acceptance: describe(accepted.map((x) => x.requestedTick - x.hostNextTick)),
            appDataChannelBytes: {
                host: sum(outgoing[0]),
                room: outgoing.reduce((total, row) => total + sum(row), 0),
                perSeat: outgoing,
            },
            dispatched: dispatch.length,
            acceptedFromMeasuredDispatch: accepted.length,
            confirmedHead: stop.tick,
            confirmedHash: stop.hash,
            clock,
        };
        return {
            analysis,
            config: {
                epoch: authority.find(({ kind }) => kind === 'seal').epoch,
                groupId: authority.find(({ kind }) => kind === 'seal').groupId,
                seed: SEED,
                firstTick: start.tick,
                exclusiveEnd: stop.tick,
                roster,
                snapshot: start.snapshot,
            },
            seals,
        };
    } finally {
        await Promise.all(peers.map(({ context }) => context.close()));
    }
}

try {
    await verifyNativeGpu();
    const reverse = process.env.MESH_LIVE_REVERSE === '1';
    const [a, b] = reverse
        ? [await runLive(true), await runLive(false)].reverse()
        : [await runLive(false), await runLive(true)];
    console.log(
        JSON.stringify({
            kind: 'same-clock-independent-live-runs-unpaired',
            star: a.analysis,
            mesh: b.analysis,
        }),
    );
} finally {
    await browser.close();
    await SITE.close();
}

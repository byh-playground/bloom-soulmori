const MESH = process.env.SOULMORI_QA_MESH_CUTOFF === '1';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { startLocalRelay } from '../server/local.js';
import { soulmoriPeer } from './qa-multiplayer-peer.mjs';

const CLOCK = process.env.SOULMORI_QA_MESH_CLOCK === '1';
const RELAY = process.env.SOULMORI_QA_CUTOFF_RELAY ?? 'http://127.0.0.1:8791';
assert.ok(!CLOCK || MESH, 'Authority clock cutoff must exercise Mesh');
const NEGATIVE = process.env.SOULMORI_CUTOFF_CASE === 'missing-capsule';
const REWARD = process.env.SOULMORI_CUTOFF_CASE === 'reward';
const SITE = await startLocalRelay({ port: 0 });
const BROWSER = await chromium.launch({
    args: [
        '--use-angle=swiftshader',
        '--enable-unsafe-swiftshader',
        '--allow-loopback-in-peer-connection',
        '--disable-features=WebRtcHideLocalIpsWithMdns',
    ],
});

async function join(label) {
    const context = await BROWSER.newContext({
        viewport: { width: 430, height: 530 },
        serviceWorkers: 'block',
    });
    await context.route(
        (url) => ['http:', 'https:'].includes(url.protocol) && url.hostname !== '127.0.0.1',
        (route) => route.abort('blockedbyclient'),
    );
    await context.addInitScript(
        ({ dropCapsule, seedChest, mesh }) => {
            globalThis.WebSocket = class ObservedCutoffSocket extends WebSocket {
                constructor(...args) {
                    super(...args);
                    if (
                        new URL(String(args[0])).searchParams.get('browserStar') ===
                        (mesh ? 'mesh-preview' : 'prefer')
                    ) {
                        globalThis.__qaCutoff = () =>
                            this.send(JSON.stringify({ type: 'raid-star-owner-leaving' }));
                    }
                }
                send(data) {
                    if (typeof data === 'string' && data.startsWith('{"type":"raid-star-ready"')) {
                        // Observe the exact WSS that accepted authority, not any preview socket.
                        let closeCode = null;
                        this.addEventListener('close', ({ code }) => (closeCode = code), {
                            once: true,
                        });
                        globalThis.__qaOwnerControlStatus = () => ({
                            state: this.readyState,
                            closeCode,
                        });
                    }
                    if ((dropCapsule || seedChest) && typeof data === 'string') {
                        const packet = JSON.parse(data);
                        if (dropCapsule && packet.type === 'raid-star-cutoff-closed') {
                            delete packet.capsule;
                            delete packet.snapshotHash;
                            return super.send(JSON.stringify(packet));
                        }
                        if (
                            seedChest &&
                            packet.type === 'raid-star-cutoff-closed' &&
                            packet.capsule
                        ) {
                            // Deterministic QA only: insert a real gameplay-format unopened chest
                            // into the exact final snapshot. Reward collection and save stay real.
                            const state = JSON.parse(packet.capsule.snapshot);
                            const hostId = JSON.parse(packet.capsule.inputState).group.players[0];
                            const guest = state.players.find((player) => player.id !== hostId);
                            const host = state.players.find((player) => player.id === hostId);
                            const body = state.units.find((unit) => unit.id === guest.unitId);
                            const hostBody = state.units.find((unit) => unit.id === host.unitId);
                            const [x, , z] = body.poses.root.position;
                            hostBody.poses.root.position = [x + 9, 0, z + 9];
                            state.loot.drops = [
                                {
                                    key: 223,
                                    rarity: 1,
                                    rollSeed: 4421,
                                    x,
                                    z,
                                    appearAt: state.simTick + 25,
                                },
                            ];
                            packet.capsule.snapshot = JSON.stringify(state);
                            void crypto.subtle
                                .digest(
                                    'SHA-256',
                                    new TextEncoder().encode(packet.capsule.snapshot),
                                )
                                .then((hash) => {
                                    packet.snapshotHash = [...new Uint8Array(hash)]
                                        .map((byte) => byte.toString(16).padStart(2, '0'))
                                        .join('');
                                    super.send(JSON.stringify(packet));
                                });
                            return;
                        }
                    }
                    return super.send(data);
                }
            };
        },
        { dropCapsule: NEGATIVE, seedChest: REWARD, mesh: MESH },
    );
    if (MESH)
        await context.route('**/src/raid/relay/mesh-preview-socket.js', async (route) => {
            const response = await route.fetch();
            const source = await response.text();
            const marker = 'if (frame[0] === MESH_CANONICAL_TAG) {';
            assert.ok(source.includes(marker));
            await route.fulfill({
                response,
                body: source.replace(
                    marker,
                    marker + 'globalThis.__qaMeshSeals = (globalThis.__qaMeshSeals ?? 0) + 1;',
                ),
            });
        });
    if (CLOCK)
        await context.addInitScript(() => {
            const counts = { direct: 0, provisional: 0 };
            globalThis.__qaMeshCarrier = counts;
            const add = RTCDataChannel.prototype.addEventListener;
            const bound = new WeakSet();
            RTCDataChannel.prototype.addEventListener = function (type, listener, options) {
                if (type === 'message' && !bound.has(this)) {
                    bound.add(this);
                    add.call(this, 'message', ({ data }) => {
                        if (!(data instanceof ArrayBuffer)) return;
                        const bytes = new Uint8Array(data);
                        if (bytes.length < 6 || bytes[0] !== 2) return;
                        if (bytes[5] === 250) counts.direct++;
                        if (bytes[5] === 252 || bytes[5] === 253) counts.provisional++;
                    });
                }
                return add.call(this, type, listener, options);
            };
        });
    const page = await context.newPage();
    const control = [];
    const urls = [];
    const play = [];
    const outgoing = [];
    page.on('websocket', (socket) => {
        if (
            new URL(socket.url()).searchParams.get('browserStar') !==
            (MESH ? 'mesh-preview' : 'prefer')
        )
            return;
        urls.push(new URL(socket.url()));
        if (CLOCK) {
            socket.on('framesent', ({ payload }) => {
                if (typeof payload !== 'string') return;
                try {
                    const message = JSON.parse(payload);
                    if (message.type?.startsWith('raid-star-')) outgoing.push(message.type);
                } catch {
                    // Ignore non-control frames.
                }
            });
        }
        socket.on('framereceived', ({ payload }) => {
            if (typeof payload !== 'string') return;
            try {
                const frame = JSON.parse(payload);
                if (frame.type?.startsWith('raid-star-')) control.push(frame);
                if (frame.type === 'welcome')
                    play.push({
                        type: frame.type,
                        player: frame.playerId,
                        channel: frame.channel,
                        ticket: frame.ticket,
                    });
                if (frame.type === 'start' && typeof frame.snapshot === 'string')
                    play.push({
                        type: frame.type,
                        group: frame.group.id,
                        epoch: frame.group.epoch,
                        tick: frame.tick,
                        hash: createHash('sha256').update(frame.snapshot).digest('hex'),
                    });
            } catch {
                // Binary play traffic is separate from cutover control.
            }
        });
    });
    const peer = soulmoriPeer({
        page,
        label,
        origin: SITE.url,
        relay: RELAY,
        networkOnly: true,
        meshPreview: MESH,
        meshClock: CLOCK,
    });
    await peer.open();
    return { peer, page, control, urls, play, outgoing };
}

async function storedLoot(page) {
    return page.evaluate(
        () =>
            new Promise((resolve, reject) => {
                const open = indexedDB.open('soulmori-v1');
                open.onerror = () => reject(open.error);
                open.onsuccess = () => {
                    const db = open.result;
                    const get = db.transaction('profiles').objectStore('profiles').get('progress');
                    get.onerror = () => {
                        db.close();
                        reject(get.error);
                    };
                    get.onsuccess = () => {
                        const profile = get.result;
                        resolve(
                            profile
                                ? {
                                      items: profile.items.map((item) => item.id),
                                      receipt: profile.run?.loot?.[223] ?? null,
                                      last: profile.lastResult?.items ?? [],
                                  }
                                : null,
                        );
                        db.close();
                    };
                };
            }),
    );
}

async function checkSingleChest(guest) {
    let saved;
    for (let i = 0; i < 50; i++) {
        saved = await storedLoot(guest.page);
        if (saved?.items.length) break;
        await delay(150);
    }
    assert.equal(saved?.items.length, 1, JSON.stringify(saved));
    assert.ok(saved.receipt === saved.items[0] || saved.last.includes(saved.items[0]));
    await guest.peer.reconnect();
    await delay(1500);
    assert.deepEqual((await storedLoot(guest.page))?.items, saved.items);
    console.log(
        JSON.stringify({
            forcedChestFixture: true,
            key: 223,
            persistedItems: saved.items.length,
            reloadDuplicates: 0,
        }),
    );
}

try {
    const host = await join('Graceful cutoff owner');
    const guest = await join('Graceful cutoff guest');
    const guestSeat = await guest.peer.seat();
    assert.ok(host.control.some(({ type }) => type === 'raid-star-start-granted'));
    assert.ok(guest.control.some(({ type }) => type === 'raid-star-edge-open'));
    assert.ok((await guest.peer.move()) > 0);
    if (MESH)
        await guest.page.waitForFunction(() => globalThis.__qaMeshSeals >= 3, null, {
            timeout: 6000,
        });
    let clockOffers = null;
    if (CLOCK) {
        assert.ok((await host.peer.move()) > 0);
        await Promise.all(
            [host, guest].map(({ page }) =>
                page.waitForFunction(
                    () => {
                        const view = window.__soulmoriWorkerView;
                        view?.requestAuthorityClock();
                        const sample = view?.authorityClock;
                        return (
                            sample?.usable && Number.isSafeInteger(sample.lastOffer?.requestedTick)
                        );
                    },
                    null,
                    { timeout: 8000 },
                ),
            ),
        );
        await guest.page.waitForFunction(() => globalThis.__qaMeshCarrier.direct > 0);
        clockOffers = await Promise.all(
            [host, guest].map(({ page }) =>
                page.evaluate(() => window.__soulmoriWorkerView.authorityClock.lastOffer),
            ),
        );
        assert.equal(await guest.page.evaluate(() => globalThis.__qaMeshCarrier.provisional), 0);
    }
    const before = await guest.peer.currentTick();
    await guest.page.evaluate(() => globalThis.__qaCutoff());
    await delay(650);
    assert.ok(
        (await guest.peer.currentTick()) > before,
        'An admitted guest cannot initiate owner cutoff',
    );
    assert.equal(
        host.control.some(({ type }) => type === 'raid-star-cutoff-request'),
        false,
    );
    host.page.once('dialog', (dialog) => dialog.accept());
    await host.page.locator('#raid-exit').click();
    for (
        let n = 0;
        n < 50 && !guest.control.some(({ type }) => type === 'raid-star-cutoff-outcome');
        n++
    ) {
        await delay(100);
    }
    const proof = host.control.find(({ type }) => type === 'raid-star-cutoff-proven');
    const outcome = guest.control.find(({ type }) => type === 'raid-star-cutoff-outcome');
    assert.ok(proof && proof.through > before, 'Stopped owner did not prove final prefix');
    assert.equal(proof.through, proof.mirroredThrough);
    assert.ok(
        host.control.some(
            ({ type, leave }) => type === 'raid-star-cutoff-request' && leave === true,
        ),
    );
    assert.equal(outcome?.through, proof.through);
    assert.equal(outcome?.result, NEGATIVE ? 'failed-closed' : 'resumed', JSON.stringify(outcome));
    let original;
    let ownerControl;
    if (CLOCK) {
        original = host.control.find(({ type }) => type === 'raid-star-participant')?.admission;
        assert.ok(original?.ticket && original.channel.startsWith('mesh-'));
        for (
            let n = 0;
            n < 35 && !guest.urls.some((url) => url.searchParams.get('ticket') === original.ticket);
            n++
        ) {
            await delay(100);
        }
        assert.ok(guest.urls.some((url) => url.searchParams.get('ticket') === original.ticket));
        assert.ok(
            guest.urls
                .filter((url) => url.searchParams.has('ticket'))
                .every((url) => url.searchParams.get('ticket') === original.ticket),
            'Only the exact delegated session can retry',
        );
        const fence = host.outgoing.indexOf('raid-star-cutoff-closed');
        assert.ok(fence >= 0, 'Old owner never closed its prefix');
        assert.equal(host.outgoing.filter((type) => type === 'raid-star-cutoff-closed').length, 1);
        assert.ok(
            !host.outgoing
                .slice(fence + 1)
                .some((type) => type === 'raid-star-mirror' || type === 'raid-star-started'),
            'Old owner published authority after cutoff',
        );
        ownerControl = await host.page
            .waitForFunction(
                () => {
                    const observed = globalThis.__qaOwnerControlStatus?.();
                    return observed?.state === WebSocket.CLOSED && observed;
                },
                null,
                { timeout: 3500 },
            )
            .then((handle) => handle.jsonValue())
            .catch(async (cause) => {
                const observed = await host.page.evaluate(() =>
                    globalThis.__qaOwnerControlStatus?.(),
                );
                throw new Error(
                    'Original owner control did not close: ' + JSON.stringify(observed ?? null),
                    { cause },
                );
            });
        assert.equal(ownerControl.state, 3);
        if (NEGATIVE) assert.equal(outcome.snapshotHash, undefined);
        else assert.match(proof.snapshotHash, /^[0-9a-f]{64}$/);
    }
    if (!NEGATIVE) {
        await guest.page.waitForFunction(
            (tick) =>
                window.__soulmoriWorkerView?.ready &&
                window.__soulmoriWorkerView?.confirmedTick > tick + 2,
            proof.through,
            { polling: 100, timeout: 8000 },
        );
        const welcome = guest.play.find(({ type }) => type === 'welcome');
        const resumed = guest.play.find(({ type }) => type === 'start');
        assert.equal(welcome?.player, guestSeat);
        if (MESH)
            assert.ok(welcome.channel.startsWith('mesh-'), 'Wrong namespace after WSS restore');
        assert.equal(await guest.peer.seat(), guestSeat);
        assert.equal(resumed?.tick, proof.through);
        assert.equal(
            resumed?.group,
            host.control.find(({ type }) => type === 'raid-star-offer')?.groupId,
        );
        assert.equal(resumed?.hash, proof.snapshotHash);
        if (CLOCK) {
            assert.equal(welcome?.channel, original.channel);
            assert.equal(welcome?.ticket, original.ticket);
            // Ownership is fenced separately; input batches retain their canonical group epoch.
            assert.equal(resumed.epoch, proof.epoch);
            await guest.page.waitForFunction(() => {
                const view = window.__soulmoriWorkerView;
                view?.requestAuthorityClock();
                return view?.ready && view.authorityClock === undefined;
            });
        }
        if (REWARD) await checkSingleChest(guest);
        else
            assert.ok(
                (await guest.peer.move()) > 0,
                'Original seat cannot move after WSS handback',
            );
    } else {
        await delay(900);
        if (CLOCK)
            assert.deepEqual(guest.play, [], 'Missing proof unexpectedly opened a WSS successor');
    }
    assert.equal(guest.urls.filter((url) => !url.searchParams.has('ticket')).length, 1);
    assert.ok(guest.urls.some((url) => url.searchParams.has('ticket')));
    console.log(
        JSON.stringify({
            transportBeforeCutover: MESH ? 'mesh' : 'star',
            previousAuthorityClockOffers: clockOffers,
            normalHostProvisionalFrames: CLOCK ? 0 : null,
            oldControlFenced: CLOCK ? true : null,
            oldControlNativeClose: ownerControl ?? null,
            finalSealProof: proof.through,
            snapshotHash: outcome.snapshotHash,
            sameTicketRetried: true,
            voluntaryLeave: true,
            successor: outcome.result,
        }),
    );
} finally {
    await BROWSER.close();
    await SITE.close();
}

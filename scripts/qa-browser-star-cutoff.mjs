const MESH = process.env.SOULMORI_QA_MESH_CUTOFF === '1';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { startLocalRelay } from '../server/local.js';
import { soulmoriPeer } from './qa-multiplayer-peer.mjs';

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
    const page = await context.newPage();
    const control = [];
    const urls = [];
    const play = [];
    page.on('websocket', (socket) => {
        if (
            new URL(socket.url()).searchParams.get('browserStar') !==
            (MESH ? 'mesh-preview' : 'prefer')
        )
            return;
        urls.push(new URL(socket.url()));
        socket.on('framereceived', ({ payload }) => {
            if (typeof payload !== 'string') return;
            try {
                const frame = JSON.parse(payload);
                if (frame.type?.startsWith('raid-star-')) control.push(frame);
                if (frame.type === 'welcome')
                    play.push({ type: frame.type, player: frame.playerId, channel: frame.channel });
                if (frame.type === 'start' && typeof frame.snapshot === 'string')
                    play.push({
                        type: frame.type,
                        group: frame.group.id,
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
        relay: 'http://127.0.0.1:8791',
        networkOnly: true,
        meshPreview: MESH,
    });
    await peer.open();
    return { peer, page, control, urls, play };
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
        if (REWARD) await checkSingleChest(guest);
        else
            assert.ok(
                (await guest.peer.move()) > 0,
                'Original seat cannot move after WSS handback',
            );
    } else await delay(900);
    assert.equal(guest.urls.filter((url) => !url.searchParams.has('ticket')).length, 1);
    assert.ok(guest.urls.some((url) => url.searchParams.has('ticket')));
    console.log(
        JSON.stringify({
            transportBeforeCutover: MESH ? 'mesh' : 'star',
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

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { startLocalRelay } from '../server/local.js';
import { soulmoriPeer } from './qa-multiplayer-peer.mjs';

const NEGATIVE = process.env.SOULMORI_CUTOFF_CASE === 'missing-capsule';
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
    await context.addInitScript((dropCapsule) => {
        globalThis.WebSocket = class ObservedCutoffSocket extends WebSocket {
            constructor(...args) {
                super(...args);
                if (String(args[0]).includes('browserStar=preview')) {
                    globalThis.__qaCutoff = () =>
                        this.send(JSON.stringify({ type: 'raid-star-cutoff-test-request' }));
                }
            }
            send(data) {
                if (dropCapsule && typeof data === 'string') {
                    const packet = JSON.parse(data);
                    if (packet.type === 'raid-star-cutoff-closed') {
                        delete packet.capsule;
                        delete packet.snapshotHash;
                        return super.send(JSON.stringify(packet));
                    }
                }
                return super.send(data);
            }
        };
    }, NEGATIVE);
    const page = await context.newPage();
    const control = [];
    const urls = [];
    const play = [];
    page.on('websocket', (socket) => {
        if (!socket.url().includes('browserStar=preview')) return;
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
        browserStarPreview: true,
    });
    await peer.open();
    return { peer, page, control, urls, play };
}

try {
    const host = await join('Graceful cutoff owner');
    const guest = await join('Graceful cutoff guest');
    assert.ok(host.control.some(({ type }) => type === 'raid-star-start-granted'));
    assert.ok(guest.control.some(({ type }) => type === 'raid-star-edge-open'));
    assert.ok((await guest.peer.move()) > 0);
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
    await host.page.evaluate(() => globalThis.__qaCutoff());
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
        assert.equal(await guest.peer.seat(), guestSeat);
        assert.equal(resumed?.tick, proof.through);
        assert.equal(resumed?.hash, proof.snapshotHash);
        assert.ok((await guest.peer.move()) > 0, 'Original seat cannot move after WSS handback');
    } else await delay(900);
    assert.equal(guest.urls.filter((url) => !url.searchParams.has('ticket')).length, 1);
    assert.ok(guest.urls.some((url) => url.searchParams.has('ticket')));
    console.log(
        JSON.stringify({
            finalSealProof: proof.through,
            snapshotHash: outcome.snapshotHash,
            sameTicketRetried: true,
            successor: outcome.result,
        }),
    );
} finally {
    await BROWSER.close();
    await SITE.close();
}

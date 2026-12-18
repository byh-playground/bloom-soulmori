import { chromium } from 'playwright';
import { startLocalRelay } from '../server/local.js';

const site = await startLocalRelay({ port: 0 });
let browser;
try {
    browser = await chromium.launch({
        args: [
            '--allow-loopback-in-peer-connection',
            '--disable-features=WebRtcHideLocalIpsWithMdns',
        ],
    });
    const page = await browser.newPage();
    await page.goto(site.url + '/manifest.webmanifest');
    const result = await page.evaluate(async () => {
        const { createBrowserRaidRelay } = await import('/src/raid/relay/browser-raid-relay.js');
        const { RtcRelaySocket } = await import('/src/raid/relay/rtc-relay-socket.js');
        const { createRaidConnection } = await import('/src/raid/online-client.js');
        const { createWorkerRaidSocketFactory, createWindowRaidSocketBridge } =
            await import('/src/raid/relay/worker-raid-socket.js');
        const relay = createBrowserRaidRelay();
        const bridges = [];
        const peers = [];
        const clients = [];
        const pumps = [];
        async function until(read, description) {
            const max = performance.now() + 8000;
            while (performance.now() < max) {
                const value = read();
                if (value) return value;
                await new Promise((resolve) => setTimeout(resolve, 10));
            }
            throw new Error(description);
        }
        async function gather(peer) {
            return until(
                () => peer.iceGatheringState === 'complete' && peer.localDescription,
                'ICE did not gather',
            );
        }
        async function pair() {
            const owner = new RTCPeerConnection();
            const client = new RTCPeerConnection();
            peers.push(owner, client);
            const ownerChannel = owner.createDataChannel('raid');
            let clientChannel;
            client.addEventListener('datachannel', ({ channel }) => {
                clientChannel = channel;
            });
            await owner.setLocalDescription(await owner.createOffer());
            await client.setRemoteDescription(await gather(owner));
            await client.setLocalDescription(await client.createAnswer());
            await owner.setRemoteDescription(await gather(client));
            await until(
                () => ownerChannel.readyState === 'open' && clientChannel?.readyState === 'open',
                'RTC negotiation did not open both endpoints',
            );
            return [ownerChannel, clientChannel];
        }
        async function join() {
            const [owner, channel] = await pair();
            const inputs = new Map();
            let group, checkpointBytes;
            const worker = createWorkerRaidSocketFactory((packet) =>
                queueMicrotask(() => window.receive(packet)),
            );
            const window = createWindowRaidSocketBridge(
                () => ({
                    socket: new RtcRelaySocket(channel),
                    start: () => relay.connect(owner, { ...relay.reserve(), channel: 'qa' }),
                }),
                (packet) => queueMicrotask(() => worker.receive(packet)),
            );
            bridges.push(window);
            const connection = createRaidConnection({
                healthUrl: 'https://example.invalid/health',
                tier: 1,
                meta: {},
                openSocket: worker.openSocket,
                onWelcome() {},
                onStart(info) {
                    group = info.group.id;
                    checkpointBytes = info.snapshot?.length ?? 0;
                },
                onRestore() {},
                onTick(commands, { tick }) {
                    if (commands.length) inputs.set(tick, commands);
                },
                onCheckpoint: () => ({ raid: { status: 'playing' }, pad: 'x'.repeat(32_000) }),
                onState() {},
            });
            clients.push(connection);
            pumps.push(setInterval(() => connection.advance(performance.now()), 10));
            await connection.connect();
            return { group, checkpointBytes, connection, inputs };
        }
        try {
            const first = await join();
            const before = first.connection.confirmedTick;
            await until(() => first.connection.confirmedTick >= before + 3, 'Empty seal stopped');
            const guest = await join();
            if (first.group !== guest.group || guest.checkpointBytes < 32_000)
                throw new Error(
                    'Late join did not recover the same room through the framed checkpoint',
                );
            const fromTick = first.connection.confirmedTick;
            if (!first.connection.submit(Uint8Array.of(128, 128, 1)))
                throw new Error('Input was not sent');
            const agreed = await until(
                () =>
                    Array.from(first.inputs.entries()).find(
                        ([tick, input]) =>
                            tick >= fromTick &&
                            first.connection.confirmedTick > tick &&
                            guest.connection.confirmedTick > tick &&
                            JSON.stringify(input) === JSON.stringify(guest.inputs.get(tick)),
                    ),
                'Browser peers did not confirm identical input at the same tick',
            );
            guest.connection.close();
            const disconnectTick = first.connection.confirmedTick;
            await until(
                () => first.connection.confirmedTick >= disconnectTick + 3,
                'Guest disconnect interrupted the remaining client',
            );
            return {
                sameRoom: true,
                checkpointBytes: guest.checkpointBytes,
                agreedTick: agreed[0],
                continuingAfterGuestExit: true,
            };
        } finally {
            for (const pump of pumps) clearInterval(pump);
            for (const connection of clients) connection.close();
            for (const bridge of bridges) bridge.close();
            relay.close();
            for (const peer of peers) peer.close();
        }
    });
    console.log(JSON.stringify(result));
} finally {
    await browser?.close();
    await site.close();
}

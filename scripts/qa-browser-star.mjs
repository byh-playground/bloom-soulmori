import { readFile } from 'node:fs/promises';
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
    const controls = new Set([
        'raid-browser-star-control.js',
        'raid-browser-reservations.js',
        'raid-owner-fence.js',
        'raid-star-signal.js',
    ]);
    await page.route(site.url + '/_fixtures/owner/*', async (route) => {
        const file = new URL(route.request().url()).pathname.split('/').at(-1);
        if (!controls.has(file)) return route.abort();
        await route.fulfill({
            contentType: 'text/javascript',
            body: await readFile(new URL('../server/' + file, import.meta.url), 'utf8'),
        });
    });
    await page.goto(site.url + '/manifest.webmanifest');
    const participantCount = Number(process.env.SOULMORI_NATIVE_RTC_PEERS ?? 2);
    if (!Number.isSafeInteger(participantCount) || participantCount < 2 || participantCount > 30)
        throw new Error('Expected 2–30 native RTC participants');
    const result = await page.evaluate(async (participantCount) => {
        const { BrowserRaidOwner } = await import('/src/raid/relay/browser-raid-owner.js');
        const { RaidBrowserStarControl } =
            await import('/_fixtures/owner/raid-browser-star-control.js');
        const { RAID_CHANNELS } = await import('/src/raid/network-settings.js');
        const { openMeshRtcPeer } = await import('/src/vendor/gamekit/transport.js');
        const { createRaidConnection } = await import('/src/raid/online-client.js');
        const { createWorkerRaidSocketFactory, createWindowRaidSocketBridge } =
            await import('/src/raid/relay/worker-raid-socket.js');
        let relay;
        const bridges = [];
        const peers = [];
        const ownershipEdges = [];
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
        const bySeat = new Map([['host', {}]]);
        const hostSocket = bySeat.get('host');
        const seatFor = (socket) => Array.from(bySeat).find(([, value]) => value === socket)?.[0];
        const listeners = new Map();
        const coordinator = new RaidBrowserStarControl({
            clock: () => performance.now(),
            makeToken: () => 'fixture-nonce',
            leaseMs: 2500,
            readSeat: seatFor,
            socketForSeat: (id) => bySeat.get(id),
            send(socket, packet) {
                queueMicrotask(() => {
                    if (packet.type === 'raid-star-signal') {
                        for (const callback of listeners.get(seatFor(socket)) ?? [])
                            callback(packet);
                    } else if (socket === hostSocket) browserOwner.receive(packet);
                });
                return true;
            },
            onAssignment() {},
        });
        const browserOwner = new BrowserRaidOwner({
            send(packet) {
                queueMicrotask(() => coordinator.receive(hostSocket, packet));
                return true;
            },
            onReady(room) {
                relay = room;
            },
        });
        let nextGuest = 0;
        async function pair() {
            const guestId = 'guest-' + ++nextGuest;
            bySeat.set(guestId, {});
            function signaler(id, remoteId, initiator) {
                return openMeshRtcPeer({
                    signalType: 'raid-star-signal',
                    snapshotBytes: RAID_CHANNELS.snapshotBytes,
                    id,
                    epoch: 1,
                    remoteId,
                    initiator,
                    rtcConfig: { iceServers: [] },
                    send(packet) {
                        return coordinator.receive(bySeat.get(id), packet);
                    },
                    subscribe(callback) {
                        const list = listeners.get(id) ?? new Set();
                        listeners.set(id, list);
                        list.add(callback);
                        return () => list.delete(callback);
                    },
                });
            }
            const owner = signaler('host', guestId, false);
            const guest = signaler(guestId, 'host', true);
            const arms = await Promise.all([owner, guest]);
            peers.push(...arms);
            ownershipEdges.push(arms[0]);
            return arms;
        }
        async function remoteRoute() {
            const [owner, channel] = await pair();
            const admission = await coordinator.request('reserve', {});
            return () => ({
                socket: channel.socket,
                start: () => relay.connectSocket(owner.socket, { ...admission, channel: 'qa' }),
            });
        }
        async function join(local = false) {
            const route = local
                ? () => browserOwner.openLocalSeat({ channel: 'qa' })
                : await remoteRoute();
            const inputs = new Map();
            const samples = [];
            let lastBoundary = 0,
                lastBoundaryAt = 0;
            let group, checkpointBytes;
            const worker = createWorkerRaidSocketFactory((packet) =>
                queueMicrotask(() => window.receive(packet)),
            );
            const window = createWindowRaidSocketBridge(route, (packet) =>
                queueMicrotask(() => worker.receive(packet)),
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
            pumps.push(
                setInterval(() => {
                    const now = performance.now();
                    connection.advance(now);
                    if (connection.confirmedTick > lastBoundary) {
                        if (lastBoundaryAt)
                            samples.push([
                                now,
                                now - lastBoundaryAt,
                                connection.connection.confirmedBacklog,
                            ]);
                        lastBoundary = connection.confirmedTick;
                        lastBoundaryAt = now;
                    }
                }, 10),
            );
            await connection.connect();
            return { group, checkpointBytes, connection, inputs, samples };
        }
        try {
            if (!coordinator.offer(hostSocket, 'authenticated-star'))
                throw new Error('Owner offer rejected');
            await until(() => relay, 'Browser did not obtain admission grant');
            const first = await join(true);
            const before = first.connection.confirmedTick;
            await until(() => first.connection.confirmedTick >= before + 3, 'Empty seal stopped');
            const guests = [];
            for (let index = 1; index < participantCount; index++) guests.push(await join());
            const guest = guests.at(-1);
            if (
                guests.some(
                    (member) => first.group !== member.group || member.checkpointBytes < 32_000,
                )
            )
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
                            guests.every(
                                (member) =>
                                    member.connection.confirmedTick > tick &&
                                    JSON.stringify(input) ===
                                        JSON.stringify(member.inputs.get(tick)),
                            ),
                    ),
                'Browser peers did not confirm identical input at the same tick',
            );
            const bytes = async () =>
                (await Promise.all(ownershipEdges.map((edge) => edge.readPayloadBytes()))).reduce(
                    (sum, next) => sum + next,
                    0,
                );
            const beforeBytes = await bytes();
            const measured = performance.now();
            let commands = 0;
            let phase = false;
            const pulse = setInterval(() => {
                phase = !phase;
                for (const member of [first, ...guests]) {
                    if (member.connection.submit(Uint8Array.of(phase ? 200 : 128, 128, 0)))
                        commands++;
                }
            }, 200);
            await new Promise((resolve) => setTimeout(resolve, 2500));
            clearInterval(pulse);
            const sampleSeconds = (performance.now() - measured) / 1000;
            const hostPayloadBytes = (await bytes()) - beforeBytes;
            const percentile = (values, pct) =>
                values.sort((a, b) => a - b)[Math.ceil(values.length * pct) - 1];
            const byClient = [first, ...guests].map((member) => {
                const rows = member.samples.filter(([at]) => at >= measured);
                return {
                    samples: rows.length,
                    confirmedGapP95Ms: percentile(
                        rows.map((row) => row[1]),
                        0.95,
                    ),
                    appliedBacklogP95Ticks: percentile(
                        rows.map((row) => row[2]),
                        0.95,
                    ),
                };
            });
            if (byClient.some(({ samples }) => samples < 20))
                throw Error('Too few cadence samples');
            guest.connection.close();
            const disconnectTick = first.connection.confirmedTick;
            await until(
                () => first.connection.confirmedTick >= disconnectTick + 3,
                'Guest disconnect interrupted the remaining client',
            );
            return {
                participants: 1 + guests.length,
                steady: { commands, sampleSeconds, hostPayloadBytes, byClient },
                sameRoom: guests.every((member) => first.group === member.group),
                checkpointBytes: guest.checkpointBytes,
                agreedTick: agreed[0],
                continuingAfterGuestExit: true,
            };
        } finally {
            for (const pump of pumps) clearInterval(pump);
            for (const connection of clients) connection.close();
            for (const bridge of bridges) bridge.close();
            browserOwner.close();
            coordinator.disconnect(hostSocket);
            for (const peer of peers) peer.close();
        }
    }, participantCount);
    console.log(JSON.stringify(result));
} finally {
    await browser?.close();
    await site.close();
}

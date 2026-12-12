import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname, dirname, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { WebSocketServer } from 'ws';
import { createChannelDirectory, createRelayRuntime } from '../src/vendor/gamekit/game-server.js';
import { CHANNEL_JOIN_CLOSE_CODES } from '../src/vendor/gamekit/transport.js';
import { RAID_CHANNELS, RAID_COMPATIBILITY } from '../src/raid/network-settings.js';
import { RAID_RELAY_CLOCK } from './relay-clock.js';
import { createRaidRelay } from './relay-core.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const types = {
    '.html': 'text/html',
    '.js': 'text/javascript',
    '.css': 'text/css',
    '.json': 'application/json',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.webp': 'image/webp',
    '.svg': 'image/svg+xml',
};

export async function startLocalRelay({
    port = 8081,
    channelCount = RAID_CHANNELS.maxChannels,
    onDiagnostic,
} = {}) {
    const channels = new Map();
    const directories = new Map();
    const admissions = new WeakMap();
    const wss = new WebSocketServer({
        noServer: true,
        maxPayload: RAID_CHANNELS.snapshotBytes * 2,
    });
    let available = true;
    function runtime(id) {
        if (!channels.has(id)) {
            channels.set(
                id,
                createRelayRuntime({
                    ...RAID_RELAY_CLOCK,
                    createCore() {
                        const core = createRaidRelay({ onDiagnostic });
                        return {
                            ...core,
                            get size() {
                                return core.size;
                            },
                            connect(socket) {
                                return core.connect(socket, admissions.get(socket));
                            },
                        };
                    },
                    onError: (error) => console.error('Relay', error.message),
                }),
            );
        }
        return channels.get(id);
    }
    function directory(tier) {
        if (!directories.has(tier)) {
            const instances = Array.from({ length: channelCount }, (_, i) => ({
                id: String(i),
                maxChannels: 1,
                open(id) {
                    runtime(id);
                },
                reserve(id) {
                    return runtime(id).inspect().reserve();
                },
                reserveIfReset(id) {
                    return runtime(id).inspect().reserve({ emptyBattle: true });
                },
                retire() {
                    return false;
                },
            }));
            directories.set(
                tier,
                createChannelDirectory({
                    instances,
                    maxChannels: instances.length,
                    placements: instances.map((instance, i) => ({
                        channelId: 'raid-' + tier + '-' + i,
                        instanceId: instance.id,
                    })),
                }),
            );
        }
        return directories.get(tier);
    }
    const server = createServer(async (req, res) => {
        const url = new URL(req.url, 'http://localhost');
        if (url.pathname === '/health') {
            res.writeHead(200, {
                'Content-Type': 'application/json',
                'Access-Control-Allow-Origin': '*',
                'Cache-Control': 'no-store',
            });
            res.end(JSON.stringify({ ...RAID_COMPATIBILITY, available }));
            return;
        }
        try {
            const path = resolve(root, '.' + (url.pathname === '/' ? '/index.html' : url.pathname));
            if (
                !path.startsWith(root + sep) ||
                !/^\/(index\.html|src\/)/.test(url.pathname === '/' ? '/index.html' : url.pathname)
            )
                throw Error('Not found');
            const body = await readFile(path);
            res.writeHead(200, {
                'Content-Type': types[extname(path)] || 'application/octet-stream',
                ...(extname(path) === '.html' && {
                    'Cross-Origin-Opener-Policy': 'same-origin',
                    'Cross-Origin-Embedder-Policy': 'require-corp',
                }),
            });
            res.end(body);
        } catch {
            if (!res.headersSent) res.writeHead(404);
            res.end();
        }
    });
    server.on('upgrade', async (request, socket, head) => {
        try {
            const url = new URL(request.url, 'http://localhost');
            const tier = Number(url.searchParams.get('tier'));
            if (
                !available ||
                url.pathname !== '/multiplayer' ||
                !Number.isInteger(tier) ||
                tier < 1 ||
                tier > 6
            )
                throw Error('Unavailable');
            let channel = url.searchParams.get('channel');
            let ticket = url.searchParams.get('ticket');
            const resume = Boolean(channel && ticket);
            const dir = directory(tier);
            if (resume) await dir.ready;
            const knownChannel = resume && dir.route(channel);
            if (!resume) {
                const entry = await dir.assign({
                    previousChannelId: url.searchParams.get('previous') ?? undefined,
                });
                if (entry.status !== 'assigned') throw Error('Channel full');
                channel = entry.route.channelId;
                ticket = entry.ticket;
            }
            if (socket.destroyed) return;
            wss.handleUpgrade(request, socket, head, (ws) => {
                if (resume && !knownChannel) {
                    ws.close(CHANNEL_JOIN_CLOSE_CODES.invalidSession, 'Unknown channel');
                    return;
                }
                ws.binaryType = 'arraybuffer';
                admissions.set(ws, { ticket, resume, channel });
                runtime(channel).connect(ws);
            });
        } catch {
            if (!socket.destroyed)
                socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
        }
    });
    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, '127.0.0.1', resolve);
    });
    return {
        url: 'http://127.0.0.1:' + server.address().port,
        setAvailable(value) {
            available = Boolean(value);
        },
        close() {
            for (const channel of channels.values()) channel.close();
            for (const client of wss.clients) client.terminate();
            wss.close();
            return new Promise((resolve) => server.close(resolve));
        },
    };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
    const server = await startLocalRelay({ port: Number(process.env.PORT) || 8081 });
    console.log(
        'Soulmori local relay: ' +
            server.url +
            '/?relay=' +
            encodeURIComponent(server.url + '/health'),
    );
    process.on('SIGINT', () => server.close());
}

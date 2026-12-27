import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname, dirname, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { WebSocketServer } from 'ws';
import { createRelayRuntime } from '../src/vendor/gamekit/game-server.js';
import { RaidDirectory } from './raid-directory.js';
import { CHANNEL_JOIN_CLOSE_CODES } from '../src/vendor/gamekit/transport.js';
import { RAID_CHANNELS, RAID_COMPATIBILITY } from '../src/raid/network-settings.js';
import { RAID_RELAY_CLOCK } from '../src/raid/relay/relay-clock.js';
import { createRaidRelay } from '../src/raid/relay/relay-core.js';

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

class LocalRoomPool {
    #channels = new Map();
    #directories = new Map();
    #admissions = new WeakMap();
    #diagnostic;
    #count;
    constructor(count, diagnostic) {
        this.#count = count;
        this.#diagnostic = diagnostic;
    }
    connect(channel, socket, admission) {
        this.#admissions.set(socket, admission);
        this.runtime(channel).connect(socket);
    }
    close() {
        for (const channel of this.#channels.values()) channel.close();
    }
    runtime(id) {
        if (!this.#channels.has(id)) {
            this.#channels.set(
                id,
                createRelayRuntime({
                    ...RAID_RELAY_CLOCK,
                    createCore: () => {
                        const core = createRaidRelay({ onDiagnostic: this.#diagnostic });
                        const admissions = this.#admissions;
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
        return this.#channels.get(id);
    }
    directory(tier) {
        if (!this.#directories.has(tier)) {
            this.#directories.set(
                tier,
                new RaidDirectory({
                    tier,
                    count: this.#count,
                    inspect: (id) => this.runtime(id).inspect().occupancy(),
                    reserve: (id, options) => this.runtime(id).inspect().reserve(options),
                }),
            );
        }
        return this.#directories.get(tier);
    }
}

class LocalRelayServer {
    #pool;
    #wss;
    #server;
    #available = true;
    #url;
    constructor(channelCount, diagnostic) {
        this.#pool = new LocalRoomPool(channelCount, diagnostic);
        this.#wss = new WebSocketServer({
            noServer: true,
            maxPayload: RAID_CHANNELS.snapshotBytes * 2,
        });
        this.#server = createServer((req, res) => this.#http(req, res));
        this.#server.on('upgrade', (req, sock, head) => this.#upgrade(req, sock, head));
    }
    get url() {
        return this.#url;
    }
    setAvailable(value) {
        this.#available = Boolean(value);
    }
    async start(port) {
        await new Promise((resolve, reject) => {
            this.#server.once('error', reject);
            this.#server.listen(port, '127.0.0.1', resolve);
        });
        this.#url = 'http://127.0.0.1:' + this.#server.address().port;
        return this;
    }
    close() {
        this.#pool.close();
        for (const client of this.#wss.clients) client.terminate();
        this.#wss.close();
        return new Promise((resolve) => this.#server.close(resolve));
    }
    async #http(req, res) {
        const url = new URL(req.url, 'http://localhost');
        if (url.pathname === '/health') {
            res.writeHead(200, {
                'Content-Type': 'application/json',
                'Access-Control-Allow-Origin': '*',
                'Cache-Control': 'no-store',
            });
            res.end(JSON.stringify({ ...RAID_COMPATIBILITY, available: this.#available }));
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
    }
    async #upgrade(request, socket, head) {
        try {
            const url = new URL(request.url, 'http://localhost');
            const tier = Number(url.searchParams.get('tier'));
            if (
                !this.#available ||
                url.pathname !== '/multiplayer' ||
                !Number.isInteger(tier) ||
                tier < 1 ||
                tier > 6
            )
                throw Error('Unavailable');
            let channel = url.searchParams.get('channel');
            let ticket = url.searchParams.get('ticket');
            const resume = Boolean(channel && ticket);
            const dir = this.#pool.directory(tier);
            const knownChannel = resume && dir.has(channel);
            if (!resume) {
                const entry = await dir.assign({
                    previousChannelId: url.searchParams.get('previous') ?? undefined,
                });
                if (entry.status !== 'assigned') throw Error('Channel full');
                channel = entry.route.channelId;
                ticket = entry.ticket;
            }
            if (socket.destroyed) return;
            this.#wss.handleUpgrade(request, socket, head, (ws) => {
                if (resume && !knownChannel) {
                    ws.close(CHANNEL_JOIN_CLOSE_CODES.invalidSession, 'Unknown channel');
                    return;
                }
                ws.binaryType = 'arraybuffer';
                this.#pool.connect(channel, ws, { ticket, resume, channel });
            });
        } catch {
            if (!socket.destroyed)
                socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
        }
    }
}
// Node CLI / test harness public entrypoint.
export async function startLocalRelay({
    port = 8081,
    channelCount = RAID_CHANNELS.maxChannels,
    onDiagnostic,
} = {}) {
    return new LocalRelayServer(channelCount, onDiagnostic).start(port);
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

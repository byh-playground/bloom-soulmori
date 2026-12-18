import { once } from 'node:events';
import { createServer } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';

function forward(source, destination, opened, jitterMs, profile, seed, drop, baseMs = 0) {
    let tail = opened;
    let sequence = seed;
    source.on('message', (data, binary) => {
        if (drop?.(data, binary)) return;
        const delay = baseMs + ((++sequence * 137) % (jitterMs + 1));
        const deadline = performance.now() + delay;
        profile.frames++;
        profile.maxAddedDelayMs = Math.max(profile.maxAddedDelayMs, delay);
        tail = tail
            .then(async () => {
                const wait = deadline - performance.now();
                if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
                if (destination.readyState === WebSocket.OPEN) destination.send(data, { binary });
            })
            .catch(() => {});
    });
}

export async function startPreviewLatency(
    origin,
    exactHealth,
    jitterMs,
    { dropUpstream, baseMs = 0 } = {},
) {
    if (!Number.isSafeInteger(jitterMs) || jitterMs < 0 || jitterMs > 40) {
        throw new RangeError('Invalid Preview jitter');
    }
    if (!Number.isSafeInteger(baseMs) || baseMs < 0 || baseMs > 150) {
        throw new RangeError('Invalid loopback one-way delay');
    }
    const wss = new WebSocketServer({ noServer: true, maxPayload: 4 * 1024 * 1024 });
    const sockets = new Set();
    const profile = { frames: 0, maxAddedDelayMs: 0, upstreamBytes: 0, downstreamBytes: 0 };
    let sequence = 0;
    const server = createServer((request, response) => {
        if (request.method !== 'GET' || request.url !== '/health') {
            response.writeHead(404).end();
            return;
        }
        response.writeHead(200, {
            'access-control-allow-origin': '*',
            'cross-origin-resource-policy': 'cross-origin',
            'content-type': 'application/json',
        });
        response.end(JSON.stringify(exactHealth));
    });
    server.on('upgrade', (request, socket, head) => {
        const path = new URL(request.url, 'http://127.0.0.1');
        if (path.pathname !== '/multiplayer') {
            socket.destroy();
            return;
        }
        const upstream = new URL('/multiplayer' + path.search, origin);
        upstream.protocol = upstream.protocol === 'https:' ? 'wss:' : 'ws:';
        wss.handleUpgrade(request, socket, head, (client) => {
            const relay = new WebSocket(upstream, { followRedirects: false });
            sockets.add(relay);
            const opened = once(relay, 'open').catch(() => {});
            forward(
                client,
                relay,
                opened,
                jitterMs,
                profile,
                ++sequence,
                (data, binary) => {
                    profile.upstreamBytes += data.length;
                    return dropUpstream?.(data, binary) === true;
                },
                baseMs,
            );
            forward(
                relay,
                client,
                Promise.resolve(),
                jitterMs,
                profile,
                sequence * 43,
                (data) => {
                    profile.downstreamBytes += data.length;
                    return false;
                },
                baseMs,
            );
            client.on('close', () => {
                sockets.delete(relay);
                if (relay.readyState === WebSocket.OPEN) relay.close();
                else relay.terminate();
            });
            client.on('error', () => relay.terminate());
            relay.on('error', () => client.terminate());
            relay.on('close', (code, reason) => {
                sockets.delete(relay);
                if (code === 1006 || code === 1005) client.terminate();
                else if (client.readyState === WebSocket.OPEN) client.close(code, reason);
            });
        });
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    return {
        url: 'http://127.0.0.1:' + server.address().port,
        profile,
        async close() {
            for (const relay of sockets) relay.terminate();
            for (const client of wss.clients) client.terminate();
            wss.close();
            await new Promise((resolve) => server.close(resolve));
        },
    };
}

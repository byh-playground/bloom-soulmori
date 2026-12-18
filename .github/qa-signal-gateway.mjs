import { createServer, request as upstream } from 'node:http';
import { timingSafeEqual } from 'node:crypto';

const token = Buffer.from(process.env.QA_PREFIX || '', 'ascii');
if (token.length !== 48) throw Error('QA prefix required');
function route(req, path) {
    const url = new URL(req.url, 'http://127.0.0.1');
    const parts = url.pathname.match(/^\/qa\/([a-f0-9]{48})\/(health|multiplayer)$/);
    if (!parts || parts[2] !== path || !timingSafeEqual(token, Buffer.from(parts[1]))) return null;
    return '/' + path + url.search;
}
function reject(socket, code = '404 Not Found') {
    socket.end('HTTP/1.1 ' + code + '\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
}
const server = createServer((req, res) => {
    const path = req.method === 'GET' && route(req, 'health');
    if (!path) { res.writeHead(404).end(); return; }
    const out = upstream({ hostname: '127.0.0.1', port: 8791, path }, (answer) => {
        res.writeHead(answer.statusCode, answer.headers);
        answer.pipe(res);
    });
    out.on('error', () => res.writeHead(502).end()).end();
});
server.on('upgrade', (req, socket, head) => {
    const path = route(req, 'multiplayer');
    if (!path || req.method !== 'GET' || req.headers.upgrade?.toLowerCase() !== 'websocket') {
        reject(socket); return;
    }
    const proxy = upstream({
        hostname: '127.0.0.1', port: 8791, path,
        headers: { ...req.headers, host: '127.0.0.1:8791' },
    });
    proxy.on('error', () => socket.destroy());
    proxy.on('response', (response) => {
        response.resume();
        reject(socket, response.statusCode + ' ' + (response.statusMessage || 'Upstream'));
    });
    proxy.on('upgrade', (response, live, tail) => {
        const fields = [];
        for (let n = 0; n < response.rawHeaders.length; n += 2)
            fields.push(response.rawHeaders[n] + ': ' + response.rawHeaders[n + 1]);
        socket.write('HTTP/1.1 101 Switching Protocols\r\n' + fields.join('\r\n') + '\r\n\r\n');
        if (head.length) live.write(head);
        if (tail.length) socket.write(tail);
        socket.on('error', () => live.destroy()).on('close', () => live.destroy());
        live.on('error', () => socket.destroy()).on('close', () => socket.destroy());
        live.pipe(socket).pipe(live);
    });
    proxy.end();
});
server.listen(8792, '127.0.0.1');
import { createServer, request as upstream } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { resolve, sep, extname } from 'node:path';

const privateSite = process.env.QA_STATIC_DIR ? resolve(process.env.QA_STATIC_DIR) : null;
const media = {
  '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.mjs':'text/javascript; charset=utf-8',
  '.css':'text/css; charset=utf-8', '.json':'application/json', '.webmanifest':'application/manifest+json',
  '.png':'image/png', '.jpeg':'image/jpeg', '.jpg':'image/jpeg', '.svg':'image/svg+xml',
  '.webp':'image/webp', '.woff':'font/woff', '.woff2':'font/woff2', '.mp3':'audio/mpeg', '.ogg':'audio/ogg',
  '.wav':'audio/wav', '.bin':'application/octet-stream', '.wasm':'application/wasm',
};
async function serveClient(req,res) {
  if (!privateSite || req.method !== 'GET') return false;
  const { pathname } = new URL(req.url, 'http://127.0.0.1');
  const match = pathname.match(/^\/qa\/([a-f0-9]{48})\/client\/([A-Za-z0-9_./-]*)$/);
  if (!match || !timingSafeEqual(token, Buffer.from(match[1]))) return false;
  const relative = match[2] || 'index.html';
  if (!/^(index\.html|manifest\.webmanifest|guest-qa\.mjs|(?:src|pwa)\/[^.][A-Za-z0-9_./-]*)$/.test(relative) ||
      relative.split('/').some((x)=>!x || x==='.' || x==='..' || x.startsWith('.'))) return false;
  const file = resolve(privateSite, relative);
  if (!file.startsWith(privateSite+sep)) return false;
  const info = await stat(file).catch(()=>null);
  if (!info?.isFile() || !media[extname(file)]) return false;
  res.writeHead(200, {
    'Content-Type': media[extname(file)],
    'Content-Length': info.size,
    'Cache-Control': 'no-store',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Embedder-Policy': 'require-corp',
    'Referrer-Policy': 'no-referrer',
  });
  createReadStream(file).on('error',()=>res.destroy()).pipe(res);
  return true;
}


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
const server = createServer(async (req, res) => {
    if (await serveClient(req, res)) return;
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
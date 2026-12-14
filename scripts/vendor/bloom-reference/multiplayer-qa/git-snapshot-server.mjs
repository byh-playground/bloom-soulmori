import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { extname } from 'node:path';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const mime = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json',
    '.webmanifest': 'application/manifest+json',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.webp': 'image/webp',
    '.svg': 'image/svg+xml',
    '.woff2': 'font/woff2',
};

async function git(cwd, args, encoding = 'utf8') {
    return (await exec('git', args, { cwd, encoding, maxBuffer: 32 * 1024 * 1024 })).stdout;
}

export async function resolveSnapshot(cwd, ref) {
    const sha = (
        await git(cwd, ['rev-parse', '--verify', '--end-of-options', ref + '^{commit}'])
    ).trim();
    if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(sha))
        throw Error('Git did not return a commit SHA');
    return sha;
}

async function readBlobs(cwd, sha, allow) {
    const entries = await git(cwd, ['ls-tree', '-rz', sha]);
    const blobs = new Map();
    for (const entry of entries.split('\0')) {
        if (!entry) continue;
        const tab = entry.indexOf('\t');
        const [mode, type, id] = entry.slice(0, tab).split(' ');
        const path = entry.slice(tab + 1);
        if (type === 'blob' && (mode === '100644' || mode === '100755') && allow(path))
            blobs.set(path, id);
    }
    return blobs;
}

function routePath(url) {
    try {
        const wanted = decodeURIComponent(new URL(url, 'http://127.0.0.1').pathname.slice(1));
        if (
            wanted.includes('\\') ||
            wanted.split('/').some((part) => part === '..' || part === '.')
        )
            return null;
        return wanted || 'index.html';
    } catch {
        return null;
    }
}

// Two localhost origins keep storage/session identities separate. Only explicitly
// allowed tracked blobs are served; neither worktrees nor shell interpolation are needed.
export async function serveGitSnapshot({ cwd, ref, allow }) {
    if (typeof allow !== 'function')
        throw new TypeError('Snapshot server needs an asset allowlist');
    const sha = await resolveSnapshot(cwd, ref);
    const blobs = await readBlobs(cwd, sha, allow);
    if (!blobs.has('index.html')) throw Error('Snapshot does not include an allowed index.html');
    const cache = new Map();
    const server = createServer(async (req, res) => {
        const path = routePath(req.url);
        if ((req.method !== 'GET' && req.method !== 'HEAD') || !blobs.has(path)) {
            res.writeHead(404).end();
            return;
        }
        try {
            const id = blobs.get(path);
            if (!cache.has(id)) cache.set(id, git(cwd, ['cat-file', 'blob', id], 'buffer'));
            const data = await cache.get(id);
            const extension = extname(path);
            res.writeHead(200, {
                'Content-Type': mime[extension] ?? 'application/octet-stream',
                'X-Content-Type-Options': 'nosniff',
                'Cache-Control': 'no-store',
                ...(extension === '.html' && {
                    'Cross-Origin-Opener-Policy': 'same-origin',
                    'Cross-Origin-Embedder-Policy': 'require-corp',
                }),
            });
            res.end(req.method === 'HEAD' ? undefined : data);
        } catch {
            res.writeHead(500).end();
        }
    });
    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
    });
    return {
        sha,
        url: 'http://127.0.0.1:' + server.address().port,
        close: () =>
            new Promise((resolve, reject) =>
                server.close((error) => (error ? reject(error) : resolve())),
            ),
    };
}

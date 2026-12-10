import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const root = process.cwd();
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
const server = createServer(async (req, res) => {
    try {
        const pathname = new URL(req.url, 'http://localhost').pathname;
        const file = resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
        if (!file.startsWith(root + '/')) throw Error('Invalid local file');
        res.setHeader('Content-Type', types[extname(file)] || 'application/octet-stream');
        res.end(await readFile(file));
    } catch {
        res.statusCode = 404;
        res.end();
    }
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const directory = await mkdtemp(join(tmpdir(), 'soulmori-raid-'));
const executable = execFileSync('sh', ['-c', 'command -v google-chrome || command -v chromium'], {
    encoding: 'utf8',
}).trim();
const url = 'http://127.0.0.1:' + server.address().port + '/?scene=R4&debug=1&manual=1';
const browser = spawn(
    executable,
    [
        '--headless=new',
        '--no-sandbox',
        '--disable-dev-shm-usage',
        '--use-angle=swiftshader',
        '--enable-unsafe-swiftshader',
        '--remote-debugging-port=0',
        '--user-data-dir=' + directory,
        '--window-size=960,540',
        url,
    ],
    { stdio: 'ignore' },
);
let socket;
try {
    let port;
    for (let i = 0; i < 100 && !port; i++) {
        try {
            port = (await readFile(join(directory, 'DevToolsActivePort'), 'utf8')).split('\n')[0];
        } catch {
            await delay(100);
        }
    }
    assert(port, 'Chromium DevTools did not start');
    const pages = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
    const tab = pages.find((page) => page.type === 'page');
    assert(tab);
    socket = new WebSocket(tab.webSocketDebuggerUrl);
    await once(socket, 'open');
    let sequence = 0;
    const pending = new Map();
    socket.addEventListener('message', (event) => {
        const response = JSON.parse(event.data);
        const callback = pending.get(response.id);
        if (callback) {
            pending.delete(response.id);
            callback(response);
        }
    });
    function evaluate(expression) {
        const id = ++sequence;
        return new Promise((resolveResult, reject) => {
            const timer = setTimeout(() => reject(Error('DevTools evaluation timeout')), 30000);
            pending.set(id, (response) => {
                clearTimeout(timer);
                if (response.error || response.result.exceptionDetails) {
                    reject(Error(JSON.stringify(response.error || response.result.exceptionDetails)));
                } else resolveResult(response.result.result.value);
            });
            socket.send(
                JSON.stringify({
                    id,
                    method: 'Runtime.evaluate',
                    params: { expression, awaitPromise: true, returnByValue: true },
                }),
            );
        });
    }
    let ready = false;
    for (let i = 0; i < 120 && !ready; i++) {
        ready = await evaluate('Boolean(window.__soulmoriCapture)').catch(() => false);
        if (!ready) await delay(200);
    }
    assert(ready, await evaluate('document.getElementById("loading")?.textContent'));
    const evidence = await evaluate(`(async () => {
        const model = await import('/src/progression/model.js');
        const profile = model.computeProfile(model.getLoadout(model.defaultProfile(1)));
        const capture = window.__soulmoriCapture;
        const initial = capture.join('ally', { ...profile, hp: 200, power: 55, dashDistance: 10 }, 8, 12);
        const moved = capture.stepCommands(6, [
            { playerId: 'local', payload: [255,128,0] },
            { playerId: 'ally', payload: [1,128,0] }
        ]);
        const dashed = capture.stepCommands(1, [
            { playerId: 'local', payload: [128,128,0] },
            { playerId: 'ally', payload: [128,128,1] }
        ]);
        const dead = capture.hitPlayer('local', 10000);
        const revived = capture.stepCommands(49, []);
        return { initial, moved, dashed, dead, revived };
    })()`);
    const { initial, moved, dashed, dead, revived } = evidence;
    assert.equal(initial.participants.length, 2);
    assert.equal(initial.participants[1].maxHp, 200);
    assert.equal(initial.participants[1].power, 55);
    assert(moved.participants[0].position[0] > 0.2);
    assert(moved.participants[1].position[0] < 7.8);
    assert.equal(dashed.participants[0].dashing, false);
    assert.equal(dashed.participants[1].dashing, true);
    assert.equal(dead.status, 'playing');
    assert.equal(dead.participants[0].phase, 'reviving');
    assert.equal(dead.participants[0].ownedSouls.length, 1);
    assert.equal(dead.participants[1].ownedSouls.length, 0);
    assert.equal(dead.participants[1].revives, 5);
    assert.equal(revived.participants[0].phase, 'alive');
    assert.equal(revived.participants[0].revives, 4);
    console.log('RAID_BROWSER_EVIDENCE ' + JSON.stringify(evidence));
} finally {
    socket?.close();
    browser.kill();
    server.close();
    await once(browser, 'exit').catch(() => {});
    await rm(directory, { recursive: true, force: true });
}

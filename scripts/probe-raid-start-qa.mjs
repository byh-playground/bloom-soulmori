import { Agent } from 'node:https';
import WS from 'ws';
import { defaultProfile, getLoadout } from '../src/progression/model.js';
import { RAID_COMPATIBILITY } from '../src/raid/network-settings.js';
import { parseGuestProfile } from '../src/vendor/gamekit/transport.js';
const meta = {
    guest: parseGuestProfile({ nickname: '배포 확인', displayId: 'TEST' }),
    loadout: getLoadout(defaultProfile(42)),
};
const endpoints = process.argv.slice(2);
if (![2, 4].includes(endpoints.length)) throw Error('Expected isolated Preview URLs');
const OLD = [
    'gamekit-failover-f1de3710-bloom-soulmori-gamekit.byh-playground.workers.dev',
    'gamekit-failover-c6b3b9d5-bloom-soulmori-gamekit.byh-playground.workers.dev',
];
const MODES = ['sqlite', 'memory', 'old-f1', 'old-c6'];
const agent = new Agent({ proxyEnv: process.env });
await Promise.all(
    endpoints.map(
        (endpoint, index) =>
            new Promise((resolve) => {
                const mode = MODES[index];
                const target = new URL(endpoint);
                if (
                    target.protocol !== 'https:' ||
                    target.username ||
                    target.password ||
                    target.port ||
                    target.search ||
                    target.hash ||
                    (index < 2
                        ? !new RegExp(
                              '^gamekit-diag-' +
                                  mode +
                                  '-[a-f0-9]{8}-bloom-soulmori-gamekit[.]byh-playground[.]workers[.]dev$',
                          ).test(target.hostname)
                        : target.hostname !== OLD[index - 2]) ||
                    target.pathname !== '/'
                )
                    throw Error('Refusing a non-diagnostic endpoint');
                target.protocol = 'wss:';
                target.pathname = '/multiplayer';
                target.searchParams.set('tier', '1');
                const started = performance.now();
                let phase = 'connect';
                let done = false;
                const log = (event, extra = {}) =>
                    console.log(
                        JSON.stringify({
                            mode,
                            ms: Math.round(performance.now() - started),
                            event,
                            ...extra,
                        }),
                    );
                const ws = new WS(target, { handshakeTimeout: 15000, agent });
                const finish = (result) => {
                    if (done) return;
                    done = true;
                    clearTimeout(timer);
                    log('done', { phase, result });
                    resolve();
                };
                const timer = setTimeout(() => {
                    finish('deadline');
                    ws.terminate();
                }, 22000);
                ws.on('upgrade', (response) => {
                    phase = 'upgrade';
                    log('upgrade', {
                        status: response.statusCode,
                        cfRay: response.headers['cf-ray'],
                    });
                });
                ws.on('unexpected-response', (_req, response) => {
                    phase = 'http-rejected';
                    log('response', {
                        status: response.statusCode,
                        cfRay: response.headers['cf-ray'],
                    });
                    response.resume();
                    finish('http-rejected');
                    ws.terminate();
                });
                ws.on('open', () => {
                    phase = 'websocket-open';
                    log('open');
                });
                ws.on('message', (data, binary) => {
                    if (binary) return;
                    let msg;
                    try {
                        msg = JSON.parse(data);
                    } catch {
                        return;
                    }
                    if (msg.type === 'welcome') {
                        phase = 'welcome';
                        log('welcome', {
                            matchesVersion: msg.version === RAID_COMPATIBILITY.version,
                            matchesProtocol: msg.protocol === RAID_COMPATIBILITY.protocol,
                        });
                        ws.send(JSON.stringify({ type: 'hello', ...RAID_COMPATIBILITY, meta }));
                        log('hello-sent');
                    }
                    if (msg.type === 'start') {
                        phase = 'start';
                        log('start', {
                            tick: msg.tick,
                            hasJoin: msg.events?.some((x) => x.type === 'join'),
                        });
                        ws.send(JSON.stringify({ type: 'leave' }));
                        log('leave-sent');
                    }
                });
                ws.on('close', (code, why) => {
                    log('close', { code, reason: String(why).slice(0, 120) });
                    finish(phase === 'start' ? 'joined' : 'closed-before-start');
                });
                ws.on('error', (err) => {
                    log('error', { message: err.message });
                    finish('error');
                });
            }),
    ),
);

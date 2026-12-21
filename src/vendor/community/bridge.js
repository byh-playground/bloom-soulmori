// Same-origin game SDK. The host validates both the catalog and the running client.
export const sdkVersion = 2;
const channel = 'bloom.community.lifecycle';
const handshakeMs = 12000;
const startupMs = 45000;
const closeMs = 10000;
const heartbeatMs = 4000;
const validId = (value) => typeof value === 'string' && /^[0-9a-f-]{36}$/i.test(value);
const packet = (type, fields) => ({ channel, version: sdkVersion, type, ...fields });
export const validAction = (id, surface) =>
    typeof id === 'string' &&
    /^[a-z][a-z0-9-]{0,47}$/.test(id) &&
    id !== 'exit' &&
    ['game', 'panel'].includes(surface);
export function communityEntry(entryUrl) {
    const url = new URL(entryUrl);
    url.searchParams.set('bloomCommunity', String(sdkVersion));
    return url.href;
}

export function hostCommunityGame({ frame, origin, action, surface, onState, onReturn }) {
    if (!validAction(action, surface)) throw Error('Invalid Community action');
    const launchId = crypto.randomUUID();
    const listeners = new AbortController();
    const options = { signal: listeners.signal };
    let state, bootId, timer, pulse, lastResponse;
    const retired = new Set();
    function send(type, fields = {}) {
        frame.contentWindow?.postMessage(packet(type, { bootId, launchId, ...fields }), origin);
    }
    function transition(next, detail) {
        clearTimeout(timer);
        clearInterval(pulse);
        state = next;
        if (state === 'ready') {
            lastResponse = performance.now();
            pulse = setInterval(() => {
                if (document.hidden) return;
                if (performance.now() - lastResponse > heartbeatMs * 4) transition('unresponsive');
                else send('ping');
            }, heartbeatMs);
        } else if (state === 'checking') {
            send('ping');
            timer = setTimeout(() => transition('unresponsive'), heartbeatMs);
        } else if (state === 'closing') {
            timer = setTimeout(() => transition('delayed'), closeMs);
        } else if (state === 'connecting' || state === 'starting') {
            timer = setTimeout(
                () => transition('failed', '연결 시간이 초과됐어요.'),
                state === 'starting' ? startupMs : handshakeMs,
            );
        }
        if (next !== 'closed') onState(next, detail);
    }
    function close() {
        transition('closed');
        listeners.abort();
    }
    function negotiate(data) {
        if (retired.has(data.bootId) || bootId === data.bootId) return;
        if (state === 'closing' || state === 'delayed') return;
        if (bootId) retired.add(bootId);
        bootId = data.bootId;
        const supported =
            Array.isArray(data.actions) &&
            data.actions.some((item) => item?.id === action && item.surface === surface);
        if (!supported) {
            send('reject');
            transition('failed', '게임이 이 기능을 지원하지 않아요. 마을을 새로고침해 주세요.');
            return;
        }
        transition('starting');
        send('context', { action, surface });
    }
    globalThis.addEventListener(
        'message',
        ({ source, origin: sender, data }) => {
            if (
                sender !== origin ||
                source !== frame.contentWindow ||
                data?.channel !== channel ||
                !validId(data.bootId)
            )
                return;
            if (data.type === 'ready') {
                if (state === 'failed') return;
                if (data.version !== sdkVersion)
                    transition('failed', '게임과 마을의 SDK 버전이 달라요.');
                else negotiate(data);
                return;
            }
            if (
                !bootId ||
                data.version !== sdkVersion ||
                data.bootId !== bootId ||
                data.launchId !== launchId
            )
                return;
            if (data.type === 'return') {
                close();
                onReturn();
                return;
            }
            if (state === 'failed') return;
            if (data.type === 'failed') {
                transition(
                    'failed',
                    typeof data.message === 'string' ? data.message : '게임을 열지 못했어요.',
                );
            } else if (data.type === 'connected' && state === 'starting') {
                transition('ready');
            } else if (data.type === 'navigating' && (state === 'ready' || state === 'starting')) {
                retired.add(bootId);
                bootId = null;
                transition('connecting');
            } else if (
                data.type === 'pong' &&
                ['ready', 'checking', 'unresponsive'].includes(state)
            ) {
                lastResponse = performance.now();
                if (state !== 'ready') transition('ready');
            }
        },
        options,
    );
    document.addEventListener(
        'visibilitychange',
        () => {
            lastResponse = performance.now();
        },
        options,
    );
    transition('connecting');
    return {
        requestClose() {
            if (state !== 'ready' || surface !== 'panel') return;
            transition('closing');
            send('close');
        },
        wait() {
            if (state === 'delayed') transition('closing');
            if (state === 'unresponsive') transition('checking');
        },
        close,
    };
}

export function wantsCommunity(search = location.search) {
    return globalThis.parent !== globalThis && new URLSearchParams(search).has('bloomCommunity');
}

function connection(target, origin, bootId, { launchId, action, surface }) {
    const listeners = new AbortController();
    const options = { signal: listeners.signal };
    let handleClose,
        closing = false,
        ready = false;
    function send(type, fields = {}) {
        if (!listeners.signal.aborted)
            target.postMessage(packet(type, { bootId, launchId, ...fields }), origin);
    }
    function fail(message) {
        send('failed', { message });
    }
    globalThis.addEventListener(
        'message',
        (event) => {
            const m = event.data;
            if (
                event.source !== target ||
                event.origin !== origin ||
                m?.channel !== channel ||
                m.version !== sdkVersion ||
                m.launchId !== launchId ||
                m.bootId !== bootId
            )
                return;
            if (m.type === 'ping') send('pong');
            if (m.type === 'close' && surface === 'panel' && ready && !closing) {
                closing = true;
                Promise.resolve()
                    .then(handleClose)
                    .catch(() => fail('저장하지 못했어요. 변경 사항을 확인해 주세요.'));
            }
        },
        options,
    );
    globalThis.addEventListener(
        'pagehide',
        () => {
            send('navigating');
            listeners.abort();
        },
        options,
    );
    return {
        launchId,
        action,
        surface,
        fail,
        onClose(handler) {
            if (typeof handler !== 'function') throw TypeError('Expected a close handler');
            handleClose = handler;
        },
        ready() {
            if (ready) return;
            if (surface === 'panel' && !handleClose)
                return fail('패널 닫기 처리가 등록되지 않았어요.');
            ready = true;
            send('connected');
        },
        requestReturn() {
            send('return');
            listeners.abort();
        },
    };
}

export function joinCommunity({ actions }) {
    if (
        !Array.isArray(actions) ||
        !actions.length ||
        !actions.every((a) => validAction(a?.id, a?.surface))
    )
        throw Error('Invalid capabilities');
    const target = globalThis.parent,
        origin = location.origin,
        bootId = crypto.randomUUID();
    return new Promise((resolve, reject) => {
        const listeners = new AbortController();
        const timer = setTimeout(() => {
            listeners.abort();
            reject(Error('Community 응답을 받지 못했어요.'));
        }, handshakeMs);
        globalThis.addEventListener(
            'message',
            ({ origin: sender, source, data }) => {
                if (
                    source !== target ||
                    sender !== origin ||
                    data?.channel !== channel ||
                    data.bootId !== bootId
                )
                    return;
                if (data.type !== 'context' && data.type !== 'reject') return;
                clearTimeout(timer);
                listeners.abort();
                if (
                    data.type === 'reject' ||
                    data.version !== sdkVersion ||
                    !validId(data.launchId) ||
                    !actions.some((a) => a.id === data.action && a.surface === data.surface)
                ) {
                    reject(Error('지원하지 않는 커뮤니티 입장 요청입니다.'));
                    return;
                }
                resolve(connection(target, origin, bootId, data));
            },
            { signal: listeners.signal },
        );
        target.postMessage(
            packet('ready', {
                bootId,
                actions: actions.map(({ id, surface }) => ({ id, surface })),
            }),
            origin,
        );
    });
}

// Community v1 single-player lifecycle. Keep host and embedded client on this contract.
const channel = 'bloom.community.lifecycle';
const version = 1;
const idPattern = /^[0-9a-f-]{36}$/i;
const timeoutMs = 12000;
const validId = (value) => typeof value === 'string' && idPattern.test(value);
const packet = (type, fields) => ({ channel, version, type, ...fields });

export function communityEntry(entryUrl) {
    const url = new URL(entryUrl);
    url.searchParams.set('bloomCommunity', String(version));
    return url.href;
}

export function hostCommunityGame({ frame, origin, onState, onReturn }) {
    const launchId = crypto.randomUUID();
    const listeners = new AbortController();
    let bootId = null;
    let state = 'connecting';
    let timer;
    function wait() {
        clearTimeout(timer);
        onState((state = 'connecting'));
        timer = setTimeout(() => onState((state = 'failed')), timeoutMs);
    }
    globalThis.addEventListener(
        'message',
        ({ source, origin: sender, data }) => {
            if (sender !== origin || source !== frame.contentWindow || data?.channel !== channel)
                return;
            if (state === 'failed' || state === 'closed' || !validId(data.bootId)) return;
            if (data.version !== version) {
                clearTimeout(timer);
                onState((state = 'failed'));
                return;
            }
            if (data.type === 'ready') {
                if (bootId !== data.bootId) {
                    bootId = data.bootId;
                    if (state === 'ready') wait();
                }
                source.postMessage(packet('context', { bootId, launchId }), origin);
                return;
            }
            if (data.bootId !== bootId || data.launchId !== launchId) return;
            if (data.type === 'connected' && state === 'connecting') {
                clearTimeout(timer);
                onState((state = 'ready'));
            } else if (data.type === 'navigating' && state === 'ready') {
                wait();
            } else if (data.type === 'return' && state === 'ready') {
                onReturn();
            }
        },
        { signal: listeners.signal },
    );
    wait();
    return {
        close() {
            state = 'closed';
            clearTimeout(timer);
            listeners.abort();
        },
    };
}

// Top-level pages never opt into the bridge, even if a bookmarked URL includes the flag.
export function wantsCommunity(search = location.search) {
    return globalThis.parent !== globalThis && new URLSearchParams(search).has('bloomCommunity');
}

export function joinCommunity() {
    const target = globalThis.parent;
    const origin = location.origin;
    const bootId = crypto.randomUUID();
    return new Promise((resolve, reject) => {
        const listeners = new AbortController();
        const timer = setTimeout(() => {
            listeners.abort();
            reject(new Error('Community 응답을 받지 못했어요.'));
        }, timeoutMs);
        globalThis.addEventListener(
            'message',
            ({ origin: sender, source, data }) => {
                if (
                    source !== target ||
                    sender !== origin ||
                    data?.channel !== channel ||
                    data.version !== version ||
                    data.type !== 'context' ||
                    data.bootId !== bootId ||
                    !validId(data.launchId)
                )
                    return;
                clearTimeout(timer);
                listeners.abort();
                const { launchId } = data;
                const send = (type) =>
                    target.postMessage(packet(type, { bootId, launchId }), origin);
                let returned = false;
                globalThis.addEventListener(
                    'pagehide',
                    () => {
                        if (!returned) send('navigating');
                    },
                    { once: true },
                );
                resolve({
                    launchId,
                    ready: () => send('connected'),
                    requestReturn() {
                        if (returned) return;
                        returned = true;
                        send('return');
                    },
                });
            },
            { signal: listeners.signal },
        );
        target.postMessage(packet('ready', { bootId }), origin);
    });
}

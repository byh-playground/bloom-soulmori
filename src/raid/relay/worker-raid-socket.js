import { RAID_CHANNELS } from '../network-settings.js';

const KIND = 'raid-browser-socket';
// Preserve the existing IPC keys while isolating their names at this bridge.
const PROVISIONAL_MESSAGE = 'mesh-provisional';
const PROVISIONAL_SEND = 'publish-mesh';
const LIMIT = RAID_CHANNELS.snapshotBytes * 2;
const ENCODER = new TextEncoder();

class RaidSocketPayload {
    static size(data) {
        if (typeof data === 'string') return ENCODER.encode(data).length;
        if (data instanceof ArrayBuffer || ArrayBuffer.isView(data)) return data.byteLength;
        throw new TypeError('Invalid raid socket payload');
    }
}

class WorkerRaidSocket extends EventTarget {
    #send;
    #inFlight = 0;
    #state = 0;
    supportsProvisional = false;
    meshClock = false;
    binaryType = 'arraybuffer';

    constructor(send) {
        super();
        this.#send = send;
    }

    get readyState() {
        return this.#state;
    }

    get bufferedAmount() {
        return this.#inFlight;
    }

    send(data) {
        if (this.#state !== 1) throw new Error('Raid socket is not open');
        const size = RaidSocketPayload.size(data);
        if (this.bufferedAmount + size > LIMIT) throw new Error('Raid socket backlog');
        this.#inFlight += size;
        this.#send('send', { data });
    }

    publishProvisional(input) {
        if (this.supportsProvisional && this.#state === 1)
            this.#send(PROVISIONAL_SEND, { data: input });
    }

    receive({ action, data, bytes, code, reason, meshEnabled, meshClock }) {
        if (this.#state >= 2 && action !== 'closed') return;
        switch (action) {
            case 'opened':
                this.#state = 1;
                this.supportsProvisional = meshEnabled === true;
                this.meshClock = this.supportsProvisional && meshClock === true;
                break;
            case 'message':
                this.dispatchEvent(new MessageEvent('message', { data }));
                break;
            case PROVISIONAL_MESSAGE:
                if (this.supportsProvisional)
                    this.dispatchEvent(new MessageEvent('raid-provisional', { data }));
                break;
            case 'written':
                this.#inFlight = Math.max(0, this.#inFlight - bytes);
                break;
            case 'closed': {
                if (this.#state === 3) return;
                this.#state = 3;
                const event = new Event('close');
                Object.assign(event, { code, reason });
                this.dispatchEvent(event);
                break;
            }
        }
    }

    close(code = 1000, reason = '') {
        if (this.#state >= 2) return;
        this.#state = 2;
        this.#send('close', { code, reason });
    }
}

export class WorkerRaidSocketFactory {
    #socket;
    #id = 0;
    #post;
    constructor(post) {
        this.#post = post;
        this.openSocket = this.openSocket.bind(this);
    }
    openSocket(healthUrl, tier, credentials, previousChannel) {
        const generation = ++this.#id;
        this.#socket = new WorkerRaidSocket((action, options) =>
            this.#post({ type: KIND, id: generation, action, ...options }),
        );
        this.#post({
            type: KIND,
            id: generation,
            action: 'open',
            healthUrl,
            tier,
            credentials,
            previousChannel,
        });
        return this.#socket;
    }
    receive(packet) {
        if (packet?.type !== KIND) return false;
        if (packet.id === this.#id) this.#socket?.receive(packet);
        return true;
    }
}
export class WindowRaidSocketBridge {
    #openSocket;
    #post;
    #current;
    #closed = false;

    constructor(openSocket, post) {
        this.#openSocket = openSocket;
        this.#post = post;
    }

    #emit(state, action, options = {}) {
        if (!this.#closed && state === this.#current)
            this.#post({ type: KIND, id: state.id, action, ...options });
    }

    async #open(packet) {
        this.#dispose();
        const state = { id: packet.id, abort: new AbortController(), socket: null };
        this.#current = state;
        try {
            // The admission owner must not send welcome until start(); all listeners are armed first.
            const { socket, start, beforeVoluntaryLeave } = await this.#openSocket(
                packet,
                state.abort.signal,
            );
            if (this.#closed || this.#current !== state)
                return socket.close(1000, 'Stale connection');
            state.socket = socket;
            state.beforeVoluntaryLeave = beforeVoluntaryLeave;
            if (socket.readyState !== 1)
                throw new Error('Raid carrier must be established before admission');
            socket.binaryType = 'arraybuffer';
            socket.addEventListener('message', ({ data }) =>
                this.#emit(state, 'message', { data }),
            );
            socket.addEventListener('close', ({ code, reason }) =>
                this.#emit(state, 'closed', { code, reason }),
            );
            if (socket.publishProvisional)
                socket.addEventListener('raid-provisional', ({ data }) =>
                    this.#emit(state, PROVISIONAL_MESSAGE, { data }),
                );
            this.#emit(
                state,
                'opened',
                socket.publishProvisional ? { meshEnabled: true, meshClock: socket.meshClock } : {},
            );
            start();
        } catch {
            this.#emit(state, 'closed', { code: 1012, reason: 'Browser relay unavailable' });
            if (this.#current === state) this.#dispose();
        }
    }

    #dispose() {
        const state = this.#current;
        this.#current = null;
        state?.abort.abort();
        state?.socket?.close(1000, 'Route replaced');
    }

    receive(packet) {
        if (packet?.type !== KIND) return false;
        if (this.#closed) return true;
        if (packet.action === 'open') {
            void this.#open(packet);
            return true;
        }
        const state = this.#current;
        if (!state || state.id !== packet.id) return true;
        if (packet.action === 'close') {
            // The RTC socket eventually reports closed back; keep this generation until then.
            if (state.socket) state.socket.close(packet.code, packet.reason);
            else {
                this.#emit(state, 'closed', { code: packet.code, reason: packet.reason });
                this.#dispose();
            }
            return true;
        }
        if (packet.action === PROVISIONAL_SEND) {
            state.socket?.publishProvisional?.(packet.data);
            return true;
        }
        if (packet.action === 'send') {
            try {
                state.socket.send(packet.data);
                this.#emit(state, 'written', { bytes: RaidSocketPayload.size(packet.data) });
            } catch {
                state.socket?.close(1012, 'Raid socket backlog');
            }
        }
        return true;
    }

    beforeVoluntaryLeave() {
        return this.#current?.beforeVoluntaryLeave?.();
    }

    close() {
        this.#closed = true;
        this.#dispose();
    }
}

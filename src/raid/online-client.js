import { createMeshAuthorityTiming } from './relay/mesh-authority-timing.js';
import {
    bindProvisionalRaidInput,
    canPrimeOnlineRaid,
    createOnlineInput,
    createOnlineReplica,
} from './online-replica.js';
import { MultiplayerController, createRegionCommandInbox } from '../vendor/gamekit/multiplayer.js';
import { classifyChannelClose, matchesMultiplayerVersion } from '../vendor/gamekit/transport.js';
import { RaidJoinError, RaidSessionInvalidError } from './entry.js';
import {
    RaidEmoteWire,
    RaidWireCheckpoint,
    RaidWireTransport,
    RaidConnectionStatus,
} from './online-wire.js';
import { RaidTransportRoute } from './relay/raid-transport-route.js';
import { RaidCheckpointCodec } from './checkpoint.js';
import {
    RAID_NETWORK_SETTINGS,
    RAID_SNAPSHOT_INTERVAL_TICKS,
    RAID_CHANNELS,
    RAID_COMPATIBILITY,
    RAID_VERSION_MISMATCH,
} from './network-settings.js';

class RaidConnection {
    #controller;
    #events = new Map();
    #socket;
    #replica;
    #inbox;
    #world;
    #held;
    #retryHeld = false;
    #lastHeldAttempt = -1;
    #checkpointCodec;
    #input;
    #localId;
    #credentials;
    #sequence = 0;
    #connected = false;
    #ready = false;
    #closed = false;
    #reconnecting = false;
    #retryUsed = false;
    #canReassign;
    #privateChannel;
    #lastTickReceivedAt = null;
    #activation = Infinity;
    #joiningAt = null;
    #finished = false;
    #rttMs = null;
    #timeout;
    #retryTimer;
    #awaitingVisible = false;
    #lastProbe = 0;
    #timing;
    #pending = null;
    #lastClose = null;
    #listeners = new Set();
    #dial;
    #visibility;
    #meta;
    #onWelcome;
    #onCredentials;
    #onStart;
    #onRestore;
    #onCorrection;
    #onConfirmedBoundary;
    #onMissedRound;
    #onEmote;
    #onTick;
    #onState;
    constructor({
        healthUrl,
        openSocket = RaidWireTransport.open,
        visibility = globalThis.document,
        tier,
        meta,
        resumeCredentials,
        privateChannel,
        previousChannel,
        onWelcome,
        onCredentials = () => {},
        onStart,
        onRestore,
        onCorrection = () => {},
        onConfirmedBoundary = () => {},
        onMissedRound,
        onEmote,
        onCheckpoint,
        onTick,
        onState,
    }) {
        this.#onState = onState;
        this.#onTick = onTick;
        this.#onEmote = onEmote;
        this.#onMissedRound = onMissedRound;
        this.#onConfirmedBoundary = onConfirmedBoundary;
        this.#onCorrection = onCorrection;
        this.#onRestore = onRestore;
        this.#onStart = onStart;
        this.#onCredentials = onCredentials;
        this.#onWelcome = onWelcome;
        this.#meta = meta;
        if (typeof openSocket !== 'function') throw new TypeError('Raid socket factory required');
        this.#dial = (credentials) =>
            openSocket(
                healthUrl,
                tier,
                credentials,
                previousChannel,
                visibility !== globalThis.document,
            );
        this.#visibility = visibility;
        this.#controller = new MultiplayerController({
            ...RAID_NETWORK_SETTINGS,
            rollback: {
                ...RAID_NETWORK_SETTINGS.rollback,
                confirmedSnapshotIntervalTicks: RAID_SNAPSHOT_INTERVAL_TICKS,
            },
        });
        this.#checkpointCodec = new RaidCheckpointCodec(onCheckpoint);
        this.#credentials = resumeCredentials;
        // A reserved party seat must never trigger a fresh individual placement.
        this.#privateChannel = privateChannel;
        this.#canReassign = !privateChannel;
        this.#visibility?.addEventListener('visibilitychange', this.#visibilityChanged);
    }
    #control(message) {
        if (this.#socket?.readyState !== 1) return false;
        this.#socket.send(JSON.stringify(message));
        return true;
    }
    #schedule(event) {
        if (event.tick < this.#replica.tick) throw Error('Late membership event');
        if (event.type === 'join' && this.#replica.playerIndex(event.playerId) === undefined) {
            this.#replica.authorizePlayerAt(event.playerId, event.tick);
        }
        const list = this.#events.get(event.tick) ?? [];
        list.push(event);
        this.#events.set(event.tick, list);
        this.#world.invalidateFrom(event.tick);
        if (event.playerId === this.#localId && ['join', 'online'].includes(event.type))
            this.#activation = event.tick;
    }
    #state = (status) => (0, this.#onState)(status);
    #stop() {
        this.#closed = true;
        this.#ready = this.#connected = false;
        clearTimeout(this.#timeout);
        clearTimeout(this.#retryTimer);
        this.#visibility?.removeEventListener('visibilitychange', this.#visibilityChanged);
        this.#input?.close();
        this.#socket?.close();
    }
    #fail(message, invalidChannel) {
        this.#stop();
        if (this.#pending) {
            this.#pending.reject(
                invalidChannel
                    ? new RaidSessionInvalidError(message, invalidChannel)
                    : new RaidJoinError(message),
            );
            this.#pending = null;
        } else {
            (0, this.#onState)(message, true);
        }
    }
    #start(message, resume) {
        this.#input?.close();
        this.#finished = false;
        this.#listeners.clear();
        this.#events.clear();
        this.#ready = false;
        this.#activation = Infinity;
        this.#sequence = message.sequenceBase;
        this.#held = undefined;
        this.#retryHeld = false;
        this.#lastHeldAttempt = -1;
        this.#bootReplica(message);
        for (const event of message.events) this.#schedule(event);
        // A reconnected member already participated. Only a new entrant must
        // prove the round survived until their scheduled join tick.
        if (
            !resume &&
            this.#onMissedRound &&
            this.#activation > 0 &&
            Number.isSafeInteger(this.#activation)
        )
            this.#joiningAt = this.#activation;
        (0, this.#onCredentials)(this.#credentials);
        (0, this.#onStart)(message);
        this.#input = this.#createInput();
        this.#connected = true;
        this.#lastTickReceivedAt = null;
        this.#state('동기화 중…');
    }
    #bootReplica(message) {
        this.#timing = createMeshAuthorityTiming({
            socket: this.#socket,
            group: message.group,
            send: (packet) => this.#control(packet),
        });
        this.#world = createOnlineReplica(this.#controller, message, this.#localId, {
            socket: this.#socket,
            timing: this.#timing,
            readInbox: () => this.#inbox,
            checkpoint: this.#checkpointCodec,
            onRestore: this.#onRestore,
            onTick: this.#onTick,
            membership: this.#events,
            onCorrection: this.#onCorrection,
        });
        this.#replica = this.#world.replica;
        this.#inbox = createRegionCommandInbox({
            replica: this.#replica,
            onCommand: (command) => this.#world.receiveAcceptedCommand(command),
        });
    }
    #createInput() {
        return createOnlineInput(this.#replica, this.#localId, {
            currentSocket: () => this.#socket,
            listeners: this.#listeners,
            onReservation: (receipt) => this.#applyReservation(receipt),
        });
    }
    #applyReservation(receipt) {
        if (receipt.status === 'disabled') {
            this.#fail('서버가 예약 틱을 지원하지 않아요. 새로고침해 주세요.');
            return;
        }
        this.#world.rejectReservation(receipt);
        if (this.#held?.sequence === receipt.sequence && receipt.status !== 'accepted')
            this.#retryHeld = true;
    }
    #open(resume = false) {
        const current = this.#dial(resume ? this.#credentials : null);
        this.#socket = current;
        current.binaryType = 'arraybuffer';
        this.#ready = this.#connected = false;
        clearTimeout(this.#timeout);
        this.#timeout = setTimeout(
            () => this.#fail('레이드 연결 시간이 초과됐어요.'),
            RAID_CHANNELS.joinTimeoutMs,
        );
        current.addEventListener('message', (event) => this.#receive(current, event.data, resume));
        bindProvisionalRaidInput(
            current,
            () => !this.#closed && this.#socket === current && this.#world,
            () => this.#localId,
        );
        current.addEventListener('close', (event) => {
            if (this.#socket !== current || this.#closed) return;
            this.#lastClose = { code: event.code, reason: event.reason };
            // A sealed result must not be replaced by a connection recovery overlay.
            if (this.#finished) this.#stop();
            else this.#handleClose(event, resume);
        });
    }
    #handleClose(event, resume) {
        const outcome = classifyChannelClose(event.code);
        if (outcome === 'version-mismatch') {
            this.#fail(RAID_VERSION_MISMATCH);
            return;
        }
        if (resume && outcome === 'invalid-session') {
            this.#fail(
                '레이드 연결이 만료됐어요.',
                RaidTransportRoute.expiredChannel(this.#credentials),
            );
            return;
        }
        clearTimeout(this.#timeout);
        if (
            !resume &&
            !this.#replica &&
            this.#canReassign &&
            (outcome === 'retry-later' || outcome === 'invalid-session')
        ) {
            this.#canReassign = false;
            this.#credentials = null;
            this.#state('참가할 레이드를 다시 찾고 있어요…');
            this.#retryTimer = setTimeout(() => this.#open(false), 150);
            return;
        }
        this.#connected = this.#ready = false;
        this.#input?.close();
        if (this.#world && !this.#world.failed) this.#world.resetPrediction();
        if (this.#credentials && (resume || this.#replica) && !this.#retryUsed) {
            this.#retryUsed = true;
            this.#reconnecting = true;
            this.#state('기존 채널 재연결 중…');
            if (this.#visibility?.hidden) this.#awaitingVisible = true;
            else this.#retryTimer = setTimeout(() => this.#open(true), 400);
        } else this.#fail('온라인 레이드에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.');
    }
    #receive(current, data, resume) {
        if (this.#socket !== current || this.#closed) return;
        try {
            if (typeof data === 'string') this.#dispatch(JSON.parse(data), resume);
            else this.#receiveBinary(data);
        } catch (error) {
            this.#fail('레이드 동기화 오류: ' + error.message);
        }
    }
    #receiveBinary(data) {
        const before = this.#replica?.sealedThrough;
        RaidWireTransport.deliverBinary(data, this.#inbox, this.#listeners);
        if (this.#replica?.sealedThrough !== before) this.#lastTickReceivedAt = performance.now();
    }
    #dispatch(message, resume) {
        if (message.type === 'welcome') this.#welcome(message);
        else if (message.type === 'start') this.#start(message, resume);
        else if (message.type === 'membership') this.#schedule(message.event);
        else if (message.type === 'checkpoint-request')
            this.#sendCheckpoint(message.id, message.exactTick);
        else if (message.type === 'emote') this.#receiveEmote(message);
        else if (message.type === 'pong')
            this.#rttMs = RaidWireTransport.observePong(message, this.#timing);
    }
    #welcome(message) {
        if (!matchesMultiplayerVersion(RAID_COMPATIBILITY, message))
            return this.#fail(RAID_VERSION_MISMATCH);
        if (this.#privateChannel && (message.channel !== this.#privateChannel || !message.ticket))
            return this.#fail('예약한 파티 채널과 일치하지 않아요.');
        this.#localId = message.playerId;
        this.#credentials = { channel: message.channel, ticket: message.ticket };
        (0, this.#onWelcome)(this.#localId);
        this.#control({ type: 'hello', ...RAID_COMPATIBILITY, meta: this.#meta });
    }
    #sendCheckpoint(id, exactTick) {
        if (!this.#replica) return;
        if (this.#finished) {
            this.#control({ type: 'finished' });
            return;
        }
        // 이미 보관한 확정본을 요청 시에만 전송 형식으로 변환한다.
        const packet = RaidWireCheckpoint.reply(id, this.#world, exactTick);
        if (packet) this.#control(packet);
    }
    #receiveEmote(message) {
        if (this.#ready) RaidEmoteWire.receive(message, this.#localId, this.#onEmote);
    }
    #visibilityChanged = () => {
        if (this.#closed || this.#visibility?.hidden || !this.#awaitingVisible) return;
        this.#awaitingVisible = false;
        this.#retryTimer = setTimeout(() => this.#open(true), 400);
    };
    #canPrime() {
        return canPrimeOnlineRaid(this.#replica, this.#activation);
    }
    #submit(payload) {
        if (!this.#ready || !this.#input || !this.#world) return false;
        const next = this.#sequence + 1;
        if (!this.#timing) this.#sequence = next;
        if (!this.#world.submitLocal(next, payload, this.#input.submit)) return false;
        this.#sequence = next;
        if (payload[2] === 0) {
            this.#held = { sequence: next, payload: payload.slice() };
            this.#retryHeld = false;
            this.#lastHeldAttempt = this.#replica.sealedThrough;
        }
        return true;
    }
    #confirmBoundary() {
        // Keep confirmed membership in the rollback range.
        for (const tick of this.#events.keys()) {
            if (tick < this.#world.rollbackBaseTick) this.#events.delete(tick);
        }
        if (this.#missedRound()) return true;
        if (this.#joiningAt === null) (0, this.#onConfirmedBoundary)(this.#world.confirmedBoundary);
        return false;
    }
    #missedRound() {
        if (this.#joiningAt !== null && this.#world.rollbackBaseTick > this.#joiningAt) {
            const { raid } = this.#checkpointCodec.load(this.#world.saveConfirmed().bytes);
            const joined = this.#joiningAt;
            this.#joiningAt = null;
            if (Number.isSafeInteger(raid?.finishedAt) && raid.finishedAt < joined) {
                this.#control({ type: 'finished' });
                this.#control({ type: 'leave' });
                this.#stop();
                this.#pending?.resolve();
                this.#pending = null;
                (0, this.#onMissedRound)();
                return true;
            }
        }
        return false;
    }
    statusView() {
        return new RaidConnectionStatus({
            connected: () => this.#connected,
            ended: () => this.#closed,
            transitioning: () => !this.#ready,
            authorityClockActive: () => Boolean(this.#timing),
            recovering: () => this.#reconnecting,
            confirmedBacklog: () =>
                this.#replica ? this.#replica.sealedThrough - this.#replica.tick : 0,
            lastTickReceivedAt: () => this.#lastTickReceivedAt,
            epoch: () => this.#replica?.group.epoch,
            badgeMetrics: () => ({
                epoch: this.#replica?.group.epoch,
                receivedTick: this.#replica?.sealedThrough,
                appliedTick: this.#replica?.tick,
                rttMs: this.#rttMs,
                authorityClock: this.#timing?.diagnostics(),
            }),
        });
    }
    #advance(now, onApplied) {
        if (!this.#connected || !this.#replica || this.#closed) return 0;
        let count;
        try {
            const before = this.#world.confirmedBoundary;
            count = this.#controller.advanceFrame({
                now,
                replica: this.#world,
                onApplied,
                recovering: !this.#ready && !this.#canPrime(),
            });
            if (this.#world.confirmedBoundary > before && this.#confirmBoundary()) return count;
        } catch (error) {
            this.#fail('전투 동기화 오류: ' + error.message);
            return 0;
        }
        if (
            !this.#ready &&
            this.#joiningAt === null &&
            this.#canPrime() &&
            this.#world.primed &&
            (!this.#timing || this.#timing.ready(now))
        ) {
            this.#ready = true;
            this.#reconnecting = false;
            this.#retryUsed = false;
            clearTimeout(this.#timeout);
            this.#state('온라인');
            this.#pending?.resolve();
            this.#pending = null;
        }
        if (
            this.#ready &&
            this.#retryHeld &&
            this.#held &&
            this.#replica.sealedThrough > this.#lastHeldAttempt
        ) {
            this.#lastHeldAttempt = this.#replica.sealedThrough;
            this.#submit(this.#held.payload);
        }
        if (this.#timing) this.#timing.advance(now);
        else if (
            this.#ready &&
            now - this.#lastProbe >= this.#controller.settings.diagnostics.probeMs
        ) {
            this.#lastProbe = now;
            this.#control({ type: 'ping', at: now });
        }
        return count;
    }
    publicView() {
        const owner = this;
        return {
            controller: owner.#controller,
            connection: this.statusView(),
            get ready() {
                return owner.#ready;
            },
            get tick() {
                return owner.#world?.tick ?? 0;
            },
            get confirmedTick() {
                return owner.#world?.confirmedBoundary ?? 0;
            },
            get playerId() {
                return owner.#localId;
            },
            get lastClose() {
                return owner.#lastClose;
            },
            suspend() {
                if (owner.#ready) owner.#socket?.close(1000, 'Inactive');
            },
            connect() {
                if (owner.#pending || owner.#socket) throw Error('Connection already started');
                return new Promise((resolve, reject) => {
                    owner.#pending = { resolve, reject };
                    owner.#open(Boolean(owner.#credentials));
                });
            },
            submit: owner.#submit.bind(owner),
            sendEmote(packet) {
                return owner.#ready && RaidEmoteWire.send(owner.#socket, packet);
            },
            advance: owner.#advance.bind(owner),
            saveConfirmed() {
                const checkpoint = owner.#world.saveConfirmed();
                return owner.#checkpointCodec.load(checkpoint.bytes);
            },
            finish() {
                owner.#finished = true;
                owner.#control({ type: 'finished' });
            },
            close() {
                if (owner.#closed) return;
                owner.#control({ type: 'leave' });
                owner.#stop();
            },
        };
    }
}
export function createRaidConnection(options) {
    return new RaidConnection(options).publicView();
}

import { createOnlineInput, createOnlineReplica } from './online-replica.js';
import { MultiplayerController, createRegionCommandInbox } from '../vendor/gamekit/multiplayer.js';
import { classifyChannelClose, matchesMultiplayerVersion } from '../vendor/gamekit/transport.js';
import { RaidJoinError, RaidSessionInvalidError } from './entry.js';
import * as wire from './online-wire.js';
import { createRaidCheckpointCodec } from './checkpoint.js';
import { createRaidHostWorkerTransport } from './raid-host-worker-transport.js';
import {
    RAID_NETWORK_SETTINGS,
    RAID_SNAPSHOT_INTERVAL_TICKS,
    RAID_CHANNELS,
    RAID_COMPATIBILITY,
    RAID_VERSION_MISMATCH,
} from './network-settings.js';

class RaidConnection {
    #controller;
    #io;
    #recovery;
    #handoff;
    #ranges = new Map();
    #reading = false;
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
    #reassigned = false;
    #lastTickReceivedAt = null;
    #activation = Infinity;
    #joiningAt = null;
    #finished = false;
    #rttMs = null;
    #timeout;
    #retryTimer;
    #awaitingVisible = false;
    #lastProbe = 0;
    #pending = null;
    #lastClose = null;
    #listeners = new Set();
    #healthUrl;
    #visibility;
    #tier;
    #meta;
    #previousChannel;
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
        io,
        visibility = globalThis.document,
        tier,
        meta,
        resumeCredentials,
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
        this.#io = io;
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
        this.#previousChannel = previousChannel;
        this.#meta = meta;
        this.#tier = tier;
        this.#healthUrl = healthUrl;
        this.#visibility = visibility;
        this.#controller = new MultiplayerController({
            ...RAID_NETWORK_SETTINGS,
            rollback: {
                ...RAID_NETWORK_SETTINGS.rollback,
                confirmedSnapshotIntervalTicks: RAID_SNAPSHOT_INTERVAL_TICKS,
            },
        });
        this.#checkpointCodec = createRaidCheckpointCodec(onCheckpoint);
        this.#credentials = resumeCredentials;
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
    #state(status) {
        (0, this.#onState)(status);
    }
    #stop() {
        this.#closed = true;
        this.#ready = this.#connected = false;
        clearTimeout(this.#timeout);
        clearTimeout(this.#retryTimer);
        this.#visibility?.removeEventListener('visibilitychange', this.#visibilityChanged);
        this.#input?.close();
        this.#recovery?.close();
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
        this.#recovery?.close();
        this.#recovery = undefined;
        this.#reading = false;
        this.#handoff = undefined;
        this.#ranges.clear();
        this.#finished = false;
        this.#listeners.clear();
        this.#events.clear();
        this.#ready = false;
        this.#activation = message.activation ?? Infinity;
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
        if (message.recovery) {
            if (!this.#io) throw Error('Raid recovery requires the simulation packet bridge');
            this.#activation = message.activation ?? this.#activation;
            this.#bindRecovery(message.recovery);
        }
        this.#input = this.#createInput();
        this.#connected = true;
        this.#lastTickReceivedAt = null;
        this.#state('동기화 중…');
    }
    #bindRecovery(assignment) {
        this.#recovery = createRaidHostWorkerTransport({
            io: this.#io,
            playerId: this.#localId,
            send: (packet) => this.#control(packet),
            getReplica: () => this.#replica,
            onCommitted: (record) => this.#queueRange(record),
            onAuthority: (next) => {
                if (next.group.epoch !== this.#replica.group.epoch) {
                    this.#handoff = next;
                    this.#reconnecting = true;
                    this.#ready = false;
                    this.#state('기존 채널 재연결 중…');
                }
            },
            onEarly: (bytes) =>
                this.#inbox.receiveCommands(bytes, (command) =>
                    this.#world.receiveAcceptedCommand(command),
                ),
            onReceipt: (receipt) => this.#applyReservation(receipt),
            // A lost receipt is retried with the same batch; do not tear down
            // the real raid seat just because the current writer lost its lease.
            onFault() {},
        });
        this.#recovery.assign(assignment);
    }
    #queueRange(record) {
        const { group, packet } = record;
        if (group.id !== this.#replica.group.id || group.epoch < this.#replica.group.epoch) return;
        if (packet.toTick <= this.#replica.sealedThrough) return;
        const cursor = Math.max(packet.fromTick, this.#replica.sealedThrough);
        if (this.#ranges.size >= 128 && !this.#ranges.has(cursor))
            throw Error('Raid recovery range buffer full');
        this.#ranges.set(cursor, record);
        this.#drainRanges();
    }
    #drainRanges() {
        let record = this.#ranges.get(this.#replica.sealedThrough);
        while (record?.group.epoch === this.#replica.group.epoch) {
            const { packet, group } = record;
            this.#ranges.delete(this.#replica.sealedThrough);
            for (const { playerId, tick } of record.admissions ?? []) {
                if (this.#replica.playerIndex(playerId) === undefined)
                    this.#replica.authorizePlayerAt(playerId, tick);
            }
            for (const { tick, type, playerId, payload } of record.controls ?? []) {
                if (tick < this.#replica.tick) continue;
                this.#schedule(
                    type === 'join'
                        ? { tick, type, playerId, meta: payload }
                        : { tick, type, playerId },
                );
            }
            this.#replica.receive(group.hostId, packet);
            this.#inbox.discardThrough(packet.toTick);
            this.#lastTickReceivedAt = performance.now();
            record = this.#ranges.get(this.#replica.sealedThrough);
        }
    }
    #pumpRecovery() {
        if (!this.#recovery || this.#reading) return;
        const handoff = this.#handoff;
        const from = this.#replica.sealedThrough;
        if (
            handoff &&
            this.#world.confirmedBoundary === handoff.nextTick &&
            this.#replica.tick === handoff.nextTick
        ) {
            this.#world.resetPrediction();
            this.#input?.close();
            this.#bootReplica({
                group: handoff.group,
                tick: handoff.nextTick,
                admissions: handoff.admissions ?? [],
            });
            this.#sequence = Math.max(
                this.#sequence,
                new Map(handoff.sequences ?? []).get(this.#localId) ?? -1,
            );
            this.#handoff = undefined;
            this.#input = this.#createInput();
            this.#drainRanges();
            return;
        }
        if (handoff && from >= handoff.nextTick) return;
        // A normal trusted push is the fast path. A late join, lost frame or
        // authority transition uses the exact committed journal cursor.
        if (!handoff && this.#ready && performance.now() - (this.#lastTickReceivedAt ?? 0) < 250)
            return;
        this.#reading = true;
        const recovery = this.#recovery;
        void recovery
            .read(from)
            .then((record) => {
                if (this.#recovery !== recovery || this.#closed) return;
                if (record.status === 'batch') this.#queueRange(record);
                else if (record.status === 'checkpoint-required')
                    this.#socket?.close(1012, 'Raid checkpoint required');
            })
            .catch(() => {})
            .finally(() => {
                if (this.#recovery === recovery) this.#reading = false;
            });
    }
    #bootReplica(message) {
        this.#world = createOnlineReplica(this.#controller, message, this.#localId, {
            socket: this.#socket,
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
        if (this.#recovery) return { submit: this.#recovery.submit, close() {} };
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
        const current = wire.openRaidSocket(
            this.#healthUrl,
            this.#tier,
            resume ? this.#credentials : null,
            this.#previousChannel,
            this.#visibility !== globalThis.document,
        );
        this.#socket = current;
        current.binaryType = 'arraybuffer';
        this.#ready = this.#connected = false;
        clearTimeout(this.#timeout);
        this.#timeout = setTimeout(
            () => this.#fail('레이드 연결 시간이 초과됐어요.'),
            RAID_CHANNELS.joinTimeoutMs,
        );
        current.addEventListener('message', (event) => this.#receive(current, event.data, resume));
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
            this.#fail('레이드 연결이 만료됐어요.', this.#credentials.channel);
            return;
        }
        clearTimeout(this.#timeout);
        if (
            !resume &&
            !this.#replica &&
            !this.#reassigned &&
            (outcome === 'retry-later' || outcome === 'invalid-session')
        ) {
            this.#reassigned = true;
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
        const bytes = new Uint8Array(data);
        if (!this.#inbox?.receive(bytes)) {
            for (const listener of this.#listeners) listener(bytes);
        }
        if (this.#replica?.sealedThrough !== before) this.#lastTickReceivedAt = performance.now();
    }
    #dispatch(message, resume) {
        if (this.#recovery?.receive(message)) return;
        if (message.type === 'welcome') this.#welcome(message);
        else if (message.type === 'start') this.#start(message, resume);
        else if (message.type === 'membership') this.#schedule(message.event);
        else if (message.type === 'checkpoint-request') this.#sendCheckpoint(message.id);
        else if (message.type === 'emote') this.#receiveEmote(message);
        else if (message.type === 'pong') this.#rttMs = performance.now() - message.at;
    }
    #welcome(message) {
        if (!matchesMultiplayerVersion(RAID_COMPATIBILITY, message)) {
            this.#fail(RAID_VERSION_MISMATCH);
            return;
        }
        this.#localId = message.playerId;
        this.#credentials = { channel: message.channel, ticket: message.ticket };
        (0, this.#onWelcome)(this.#localId);
        this.#control({ type: 'hello', ...RAID_COMPATIBILITY, meta: this.#meta });
    }
    #sendCheckpoint(id) {
        if (!this.#replica) return;
        if (this.#finished) {
            this.#control({ type: 'finished' });
            return;
        }
        // 이미 보관한 확정본을 요청 시에만 전송 형식으로 변환한다.
        this.#control(wire.confirmedRaidReply(id, this.#world.saveConfirmed()));
    }
    #receiveEmote({ senderId, packet }) {
        if (
            !this.#ready ||
            !this.#onEmote ||
            typeof senderId !== 'string' ||
            senderId === this.#localId
        )
            return;
        const bytes = wire.decodeRaidEmote(packet);
        if (!bytes) return;
        try {
            (0, this.#onEmote)(senderId, bytes);
        } catch {
            // A failed HUD effect must not interrupt combat transport.
        }
    }
    #visibilityChanged = () => {
        if (this.#closed || this.#visibility?.hidden || !this.#awaitingVisible) return;
        this.#awaitingVisible = false;
        this.#retryTimer = setTimeout(() => this.#open(true), 400);
    };
    #canPrime() {
        return (
            this.#replica.tick > this.#activation &&
            this.#replica.sealedThrough - this.#replica.tick <= 1
        );
    }
    #submit(payload) {
        if (!this.#ready || !this.#input || !this.#world) return false;
        const next = ++this.#sequence;
        if (!this.#world.submitLocal(next, payload, this.#input.submit)) return false;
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
        const owner = this;
        return {
            get connected() {
                return owner.#connected;
            },
            get ended() {
                return owner.#closed;
            },
            get transitioning() {
                return !owner.#ready;
            },
            get recovering() {
                return owner.#reconnecting;
            },
            get confirmedBacklog() {
                return owner.#replica ? owner.#replica.sealedThrough - owner.#replica.tick : 0;
            },
            get lastTickReceivedAt() {
                return owner.#lastTickReceivedAt;
            },
            get epoch() {
                return owner.#replica?.group.epoch;
            },
            badgeMetrics() {
                return {
                    epoch: owner.#replica?.group.epoch,
                    receivedTick: owner.#replica?.sealedThrough,
                    appliedTick: owner.#replica?.tick,
                    rttMs: owner.#rttMs,
                };
            },
        };
    }
    #advance(now, onApplied) {
        if (!this.#connected || !this.#replica || this.#closed) return 0;
        let count;
        try {
            this.#recovery?.pulse(now);
            this.#pumpRecovery();
            const before = this.#world.confirmedBoundary;
            count = this.#controller.advanceFrame({
                now,
                replica: this.#world,
                onApplied,
                recovering: Boolean(this.#handoff) || (!this.#ready && !this.#canPrime()),
            });
            if (this.#world.confirmedBoundary > before && this.#confirmBoundary()) return count;
        } catch (error) {
            this.#fail('전투 동기화 오류: ' + error.message);
            return 0;
        }
        if (
            !this.#ready &&
            !this.#handoff &&
            this.#joiningAt === null &&
            this.#canPrime() &&
            this.#world.primed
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
        if (this.#ready && now - this.#lastProbe >= this.#controller.settings.diagnostics.probeMs) {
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
            get authority() {
                const state = owner.#recovery?.assignment;
                return state
                    ? {
                          roomId: state.group.id,
                          epoch: state.group.epoch,
                          hostId: state.group.hostId,
                          hostKind: state.group.hostKind,
                          standbyId: state.standbyId,
                      }
                    : null;
            },
            receiveWindow(message) {
                return owner.#recovery?.receiveWindow(message) ?? false;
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
                return owner.#ready && wire.trySendRaidEmote(owner.#socket, packet);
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

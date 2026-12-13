import {
    MultiplayerController,
    createRegionCommandInbox,
    createRegionInputClient,
    REGION_COMMAND_FRAME,
    REGION_WIDE_COMMAND_FRAME,
} from '../vendor/gamekit/multiplayer.js';
import {
    classifyChannelClose,
    createWorkerWebSocket,
    matchesMultiplayerVersion,
} from '../vendor/gamekit/transport.js';
import { RaidJoinError, RaidSessionInvalidError } from './entry.js';
import { DEFAULT_EMOTES, isEmotePacket } from '../vendor/gamekit/emotes.js';
import { createRaidCheckpointCodec } from './checkpoint.js';
import {
    RAID_COMBAT_TPS,
    RAID_NETWORK_SETTINGS,
    RAID_CHANNELS,
    RAID_COMPATIBILITY,
    RAID_VERSION_MISMATCH,
} from './network-settings.js';

function isDefaultEmote(packet) {
    if (!isEmotePacket(packet) || !DEFAULT_EMOTES.some((item) => item.id === packet[3]))
        return false;
    const view = new DataView(packet.buffer, packet.byteOffset, packet.byteLength);
    return view.getUint32(4) === 0 && view.getUint32(8) !== 0;
}

export function createRaidConnection({
    healthUrl,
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
    // 예측 틱은 저장하지 않는다. 로컬 보정은 짧은 확정 입력 이력만 다시 실행한다.
    // 합류자는 별도 확정본부터 서버의 입력·멤버십 기록을 따라잡는다.
    const controller = new MultiplayerController({
        ...RAID_NETWORK_SETTINGS,
        rollback: {
            ...RAID_NETWORK_SETTINGS.rollback,
            confirmedReplayTicks: RAID_NETWORK_SETTINGS.rollback.windowTicks,
            joinSnapshotTicks: 5 * RAID_COMBAT_TPS,
        },
    });
    const events = new Map();
    let socket;
    let replica;
    let inbox;
    let world;
    let held;
    let retryHeld = false;
    let lastHeldAttempt = -1;
    const checkpointCodec = createRaidCheckpointCodec(onCheckpoint);
    let input;
    let localId;
    let credentials = resumeCredentials;
    let sequence = 0;
    let connected = false;
    let ready = false;
    let closed = false;
    let reconnecting = false;
    let retryUsed = false;
    let reassigned = false;
    let lastTickReceivedAt = null;
    let activation = Infinity;
    let joiningAt = null;
    let donor = null;
    let finished = false;
    let rttMs = null;
    let timeout;
    let retryTimer;
    let awaitingVisible = false;
    let lastProbe = 0;
    let pending = null;
    let lastClose = null;
    const listeners = new Set();

    function control(message) {
        if (socket?.readyState !== 1) return false;
        socket.send(JSON.stringify(message));
        return true;
    }
    function schedule(event) {
        if (event.tick < replica.tick) throw Error('Late membership event');
        if (event.type === 'join' && replica.playerIndex(event.playerId) === undefined) {
            replica.authorizePlayerAt(event.playerId, event.tick);
        }
        const list = events.get(event.tick) ?? [];
        list.push(event);
        events.set(event.tick, list);
        world.invalidateFrom(event.tick);
        if (event.playerId === localId && ['join', 'online'].includes(event.type))
            activation = event.tick;
    }
    function state(status) {
        onState(status);
    }
    function stop() {
        closed = true;
        ready = connected = false;
        clearTimeout(timeout);
        clearTimeout(retryTimer);
        document.removeEventListener('visibilitychange', visibilityChanged);
        input?.close();
        socket?.close();
    }
    function fail(message, invalidChannel) {
        stop();
        if (pending) {
            pending.reject(
                invalidChannel
                    ? new RaidSessionInvalidError(message, invalidChannel)
                    : new RaidJoinError(message),
            );
            pending = null;
        } else {
            onState(message, true);
        }
    }
    function start(message, resume) {
        input?.close();
        donor = null;
        finished = false;
        listeners.clear();
        events.clear();
        ready = false;
        activation = Infinity;
        sequence = message.sequenceBase;
        held = undefined;
        retryHeld = false;
        lastHeldAttempt = -1;
        const commandSocket = socket;
        world = controller.createRollbackReplica({
            group: message.group,
            tick: message.tick,
            admissions: message.admissions,
            allowPartialFirstBatch: true,
            localPlayerId: localId,
            pollAcceptedCommands: commandSocket.pollEarlyFrames
                ? (accept) =>
                      commandSocket.pollEarlyFrames((buffer) =>
                          inbox.receiveCommands(new Uint8Array(buffer), accept),
                      )
                : undefined,
            adapter: {
                saveGraph: checkpointCodec.saveGraph,
                loadGraph: (graph) => onRestore(checkpointCodec.loadGraph(graph)),
                estimateGraphBytes: checkpointCodec.estimateGraphBytes,
                exportConfirmed: checkpointCodec.exportConfirmed,
                step({ tick, commands, resimulating, predicted }) {
                    onTick(commands, {
                        tick,
                        resimulating,
                        predicted,
                        membership: events.get(tick) ?? [],
                    });
                },
            },
            onEvent(event) {
                if (event.type === 'reconciled' || event.type === 'prediction-reset')
                    onCorrection(event);
            },
        });
        replica = world.replica;
        inbox = createRegionCommandInbox({
            replica,
            onCommand(command) {
                world.receiveAcceptedCommand(command);
            },
        });
        for (const event of message.events) schedule(event);
        // A reconnected member already participated. Only a new entrant must
        // prove the round survived until their scheduled join tick.
        if (!resume && onMissedRound && activation > 0 && Number.isSafeInteger(activation))
            joiningAt = activation;
        onCredentials(credentials);
        onStart(message);
        input = createRegionInputClient({
            replica,
            localPlayerId: localId,
            observer: true,
            transport: {
                send(bytes) {
                    if (
                        socket?.readyState !== 1 ||
                        socket.bufferedAmount > RAID_CHANNELS.snapshotBytes
                    )
                        return false;
                    socket.send(bytes);
                    return true;
                },
                subscribe(listener) {
                    listeners.add(listener);
                    return () => listeners.delete(listener);
                },
            },
            onReservation(receipt) {
                if (receipt.status === 'disabled') {
                    fail('서버가 예약 틱을 지원하지 않아요. 새로고침해 주세요.');
                    return;
                }
                world.rejectReservation(receipt);
                if (held?.sequence === receipt.sequence && receipt.status !== 'accepted')
                    retryHeld = true;
            },
            onError: () => socket?.close(1012, 'Input continuity lost'),
        });
        connected = true;
        lastTickReceivedAt = null;
        state('동기화 중…');
    }
    function open(resume = false) {
        const url = new URL(healthUrl);
        url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
        url.pathname = url.pathname.replace(/\/health\/?$/, '/multiplayer');
        url.search = new URLSearchParams({ tier: String(tier) }).toString();
        if (resume) {
            url.searchParams.set('channel', credentials.channel);
            url.searchParams.set('ticket', credentials.ticket);
        } else if (previousChannel) {
            url.searchParams.set('previous', previousChannel);
        }
        const current =
            createWorkerWebSocket(url, {
                mirrorKinds: [REGION_COMMAND_FRAME, REGION_WIDE_COMMAND_FRAME],
            }) ?? new WebSocket(url);
        socket = current;
        current.binaryType = 'arraybuffer';
        ready = connected = false;
        clearTimeout(timeout);
        timeout = setTimeout(
            () => fail('레이드 연결 시간이 초과됐어요.'),
            RAID_CHANNELS.joinTimeoutMs,
        );
        current.addEventListener('message', (event) => {
            if (socket !== current || closed) return;
            try {
                if (typeof event.data !== 'string') {
                    const before = replica?.sealedThrough;
                    const bytes = new Uint8Array(event.data);
                    if (!inbox?.receive(bytes)) {
                        for (const listener of listeners) listener(bytes);
                    }
                    if (replica?.sealedThrough !== before) lastTickReceivedAt = performance.now();
                    return;
                }
                const message = JSON.parse(event.data);
                if (message.type === 'welcome') {
                    if (!matchesMultiplayerVersion(RAID_COMPATIBILITY, message)) {
                        fail(RAID_VERSION_MISMATCH);
                        return;
                    }
                    localId = message.playerId;
                    credentials = { channel: message.channel, ticket: message.ticket };
                    onWelcome(localId);
                    control({ type: 'hello', ...RAID_COMPATIBILITY, meta });
                } else if (message.type === 'start') {
                    start(message, resume);
                } else if (message.type === 'membership') {
                    schedule(message.event);
                } else if (message.type === 'checkpoint-request' && replica) {
                    // 같은 확정본을 요청한 합류자끼리만 인코딩을 공유한다.
                    // 서버 저널에서 밀려난 경우에만 현재 확정 상태를 다시 구한다.
                    const oldest = message.oldestTick ?? 0;
                    if (finished) {
                        control({ type: 'finished' });
                        return;
                    }
                    if (!donor || donor.tick !== world.joinSnapshotTick || donor.tick < oldest) {
                        const checkpoint =
                            world.joinSnapshotTick < oldest
                                ? world.saveConfirmed()
                                : world.saveJoinSnapshot();
                        const snapshot = new TextDecoder().decode(checkpoint.bytes);
                        const { raid } = JSON.parse(snapshot);
                        if (raid && raid.status !== 'playing') {
                            control({ type: 'finished' });
                            return;
                        }
                        donor = { tick: checkpoint.tick, snapshot };
                    }
                    control({
                        type: 'checkpoint',
                        id: message.id,
                        ...donor,
                    });
                } else if (message.type === 'emote') {
                    const { senderId, packet } = message;
                    if (
                        !ready ||
                        !onEmote ||
                        typeof senderId !== 'string' ||
                        senderId === localId ||
                        !Array.isArray(packet) ||
                        packet.length !== 12 ||
                        !packet.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)
                    )
                        return;
                    const bytes = Uint8Array.from(packet);
                    if (!isDefaultEmote(bytes)) return;
                    try {
                        onEmote(senderId, bytes);
                    } catch {
                        // A failed HUD effect must not interrupt combat transport.
                    }
                } else if (message.type === 'pong') {
                    rttMs = performance.now() - message.at;
                }
            } catch (error) {
                fail('레이드 동기화 오류: ' + error.message);
            }
        });
        current.addEventListener('close', (event) => {
            lastClose = { code: event.code, reason: event.reason };
            if (socket !== current || closed) return;
            const outcome = classifyChannelClose(event.code);
            if (outcome === 'version-mismatch') {
                fail(RAID_VERSION_MISMATCH);
                return;
            }
            if (resume && outcome === 'invalid-session') {
                fail('레이드 연결이 만료됐어요.', credentials.channel);
                return;
            }
            clearTimeout(timeout);
            if (
                !resume &&
                !replica &&
                !reassigned &&
                (outcome === 'retry-later' || outcome === 'invalid-session')
            ) {
                reassigned = true;
                credentials = null;
                state('참가할 레이드를 다시 찾고 있어요…');
                retryTimer = setTimeout(() => open(false), 150);
                return;
            }
            connected = ready = false;
            input?.close();
            if (world && !world.failed) world.resetPrediction();
            if (credentials && (resume || replica) && !retryUsed) {
                retryUsed = true;
                reconnecting = true;
                state('기존 채널 재연결 중…');
                if (document.hidden) awaitingVisible = true;
                else retryTimer = setTimeout(() => open(true), 400);
            } else fail('온라인 레이드에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.');
        });
    }
    function visibilityChanged() {
        if (closed) return;
        if (document.hidden && ready) socket?.close(1000, 'Inactive');
        if (!document.hidden && awaitingVisible) {
            awaitingVisible = false;
            retryTimer = setTimeout(() => open(true), 400);
        }
    }
    document.addEventListener('visibilitychange', visibilityChanged);

    function canPrime() {
        return replica.tick > activation && replica.sealedThrough - replica.tick <= 1;
    }

    function submit(payload) {
        if (!ready || !input || !world) return false;
        const next = ++sequence;
        if (!world.submitLocal(next, payload, input.submit)) return false;
        if (payload[2] === 0) {
            held = { sequence: next, payload: payload.slice() };
            retryHeld = false;
            lastHeldAttempt = replica.sealedThrough;
        }
        return true;
    }
    const connection = {
        get connected() {
            return connected;
        },
        get ended() {
            return closed;
        },
        get transitioning() {
            return !ready;
        },
        get recovering() {
            return reconnecting;
        },
        get confirmedBacklog() {
            return replica ? replica.sealedThrough - replica.tick : 0;
        },
        get lastTickReceivedAt() {
            return lastTickReceivedAt;
        },
        get epoch() {
            return replica?.group.epoch;
        },
        badgeMetrics() {
            return {
                epoch: replica?.group.epoch,
                receivedTick: replica?.sealedThrough,
                appliedTick: replica?.tick,
                rttMs,
            };
        },
    };
    return {
        controller,
        connection,
        get ready() {
            return ready;
        },
        get tick() {
            return world?.tick ?? 0;
        },
        get confirmedTick() {
            return world?.confirmedBoundary ?? 0;
        },
        get playerId() {
            return localId;
        },
        get lastClose() {
            return lastClose;
        },
        suspend() {
            if (ready) socket?.close(1000, 'Inactive');
        },
        connect() {
            if (pending || socket) throw Error('Connection already started');
            return new Promise((resolve, reject) => {
                pending = { resolve, reject };
                open(Boolean(credentials));
            });
        },
        submit,
        sendEmote(packet) {
            if (!ready || socket?.bufferedAmount > 0 || !isDefaultEmote(packet)) return false;
            try {
                return control({ type: 'emote', packet: [...packet] });
            } catch {
                return false;
            }
        },
        advance(now, onApplied) {
            if (!connected || !replica || closed || document.hidden) return 0;
            let count;
            try {
                const before = world.confirmedBoundary;
                count = controller.advanceFrame({
                    now,
                    replica: world,
                    onApplied,
                    recovering: !ready && !canPrime(),
                });
                if (world.confirmedBoundary > before) {
                    // 확정된 입·퇴장도 로컬 복구 시작점까지는 다시 실행될 수 있다.
                    for (const tick of events.keys()) {
                        if (tick < world.rollbackBaseTick) events.delete(tick);
                    }
                    if (donor && donor.tick !== world.joinSnapshotTick) donor = null;
                    if (joiningAt !== null && world.confirmedBoundary > joiningAt) {
                        const { raid } = checkpointCodec.load(world.saveConfirmed().bytes);
                        const joined = joiningAt;
                        joiningAt = null;
                        if (Number.isSafeInteger(raid?.finishedAt) && raid.finishedAt < joined) {
                            control({ type: 'finished' });
                            control({ type: 'leave' });
                            stop();
                            pending?.resolve();
                            pending = null;
                            onMissedRound();
                            return count;
                        }
                    }
                    if (joiningAt === null) onConfirmedBoundary(world.confirmedBoundary);
                }
            } catch (error) {
                fail('전투 동기화 오류: ' + error.message);
                return 0;
            }
            if (!ready && joiningAt === null && canPrime() && world.primed) {
                ready = true;
                reconnecting = false;
                retryUsed = false;
                clearTimeout(timeout);
                state('온라인');
                pending?.resolve();
                pending = null;
            }
            if (ready && retryHeld && held && replica.sealedThrough > lastHeldAttempt) {
                lastHeldAttempt = replica.sealedThrough;
                submit(held.payload);
            }
            if (ready && now - lastProbe >= controller.settings.diagnostics.probeMs) {
                lastProbe = now;
                control({ type: 'ping', at: now });
            }
            return count;
        },
        saveConfirmed() {
            const checkpoint = world.saveConfirmed();
            return checkpointCodec.load(checkpoint.bytes);
        },
        finish() {
            finished = true;
            control({ type: 'finished' });
        },
        close() {
            if (closed) return;
            control({ type: 'leave' });
            stop();
        },
    };
}

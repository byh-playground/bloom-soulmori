import { CHANNEL_JOIN_CLOSE_CODES } from '../src/vendor/gamekit/transport.js';
import {
    RAID_CHANNELS,
    RAID_COMPATIBILITY,
    RAID_JOIN_LEAD_TICKS,
    RAID_NETWORK_SETTINGS,
} from '../src/raid/network-settings.js';
import { RAID_RELAY_CLOCK } from './relay-clock.js';
import { bindRaidSocket, sendRaidMessage } from './relay-wire.js';
import { decodeRaidRtcTail, parseRaidRtcMirror, parseRaidRtcReport } from './raid-rtc-recovery.js';

const RTC_CATCH_UP_BATCHES = 16;

/**
 * Preview transport coordinator for this room's admission owner. It never allocates
 * seats or advances a raid world, and accepts participant identities only from the
 * socket that claimed a seat. GameKit owns the authority transaction and fallback.
 */
class RaidHostRecovery {
    #authority;
    #options;
    #signal;
    #failover;
    #context;
    #state;
    #chain = Promise.resolve();
    #closed = false;
    #pendingSeals = 0;
    #countSeals = RAID_RELAY_CLOCK.createPulse({
        forwardInputs() {},
        sealTick: () => {
            this.#pendingSeals = Math.min(this.#pendingSeals + 1, 128);
        },
    });
    #pulsePending;
    #pendingPublication;
    #rtcReadySentAt = -Infinity;
    #pendingFallbackFrom;

    constructor(options, context) {
        this.#context = context;
        this.#options = options;
        this.#signal = options.createSignalRouter?.({
            readAssignment: () => this.state,
            isOnline: context.isEligible,
            forward: (id, envelope) => {
                const peer = context.getPeer(id);
                return peer ? sendRaidMessage(peer, { type: 'raid-host-signal', envelope }) : false;
            },
        });
        this.#authority = options.createAuthority(context.raidId);
        this.#failover = options.createFailoverRoom({
            authority: this.#authority,
            readRoutes: () => options.readRoutes(context.raidId),
            isWarm: (playerId, group) =>
                context.isEligible(playerId) &&
                options.isWarm(
                    playerId,
                    group,
                    (this.#state?.members ?? [])
                        .filter(
                            ({ playerId: id, status }) =>
                                status === 'online' && context.isEligible(id),
                        )
                        .map(({ playerId: id }) => id),
                ),
            isEligible: context.isEligible,
            // Only the admitted socket owned by this room can prove a close.
            isDisconnected: (id) => !context.getPeer(id)?.socket,
            clock: context.now,
            candidatePolicy: options.candidatePolicy,
            inputOptions: options.inputOptions,
            onAuthority: (state) => this.#announce(state),
            onStandby: (state) => this.#announce(state),
            onCommitted: () => {},
            rtcTail: {
                nonce: () => crypto.randomUUID(),
                decode: decodeRaidRtcTail,
                onFreeze: (request) =>
                    context.broadcast({ type: 'raid-host-rtc-freeze', ...request }),
                onRecovered: (records) => {
                    for (const record of records) {
                        context.broadcast({
                            type: 'raid-host-committed',
                            record: this.#record({ status: 'batch', ...record }),
                        });
                    }
                },
            },
        });
    }

    get state() {
        return this.#state;
    }

    #announce(state) {
        if (this.#closed) return;
        this.#state = state;
        this.#context.broadcast({ type: 'raid-host-authority', state });
    }

    #announceRtcWindow(result) {
        const previous = this.#state;
        const compact =
            previous.group.epoch === result.group.epoch &&
            previous.controlRevision === result.controlRevision &&
            !previous.pendingControls?.length &&
            !result.pendingControls.length &&
            previous.rtcVoters?.length === result.rtcVoters.length &&
            previous.rtcVoters.every((id, index) => result.rtcVoters[index] === id);
        if (!compact) {
            this.#announce(result);
            return;
        }
        this.#state = result;
        this.#context.broadcast({
            type: 'raid-host-rtc-extend',
            roomId: result.group.id,
            epoch: result.group.epoch,
            nextTick: result.nextTick,
            throughTick: result.throughTick,
            controlRevision: result.controlRevision,
        });
    }

    #run(operation) {
        const result = this.#chain.then(() => (this.#closed ? undefined : operation()));
        this.#chain = result.catch((error) => this.#context.onError(error));
        return result;
    }

    #record(result) {
        if (result.status === 'batch') {
            const { packet, ...rest } = result;
            return {
                ...rest,
                packet: {
                    ...packet,
                    commands: packet.commands.map((command) => ({
                        ...command,
                        payload: Array.from(command.payload),
                    })),
                },
            };
        }
        if (result.status === 'checkpoint-required') {
            return {
                ...result,
                checkpoint: { ...result.checkpoint, bytes: Array.from(result.checkpoint.bytes) },
            };
        }
        return result;
    }

    async #publishFrom(fromTick) {
        if (this.#closed) return;
        const record = await this.#authority.readCatchUp(fromTick);
        if (record.status !== 'batch') throw Error('Committed raid range not retained');
        this.#publish(record);
    }

    #publish(record) {
        this.#context.broadcast({ type: 'raid-host-committed', record: this.#record(record) });
        if (record.controls?.length) this.#announce(this.#state);
    }

    async #flushPublication() {
        if (this.#closed) return;
        if (this.#pendingPublication) {
            this.#state = await this.#authority.state();
            const { mirrorOnly, ...record } = this.#pendingPublication;
            if (!mirrorOnly) this.#publish(record);
            else if (record.controls?.length) this.#announce(this.#state);
            this.#pendingPublication = undefined;
        }
        if (this.#pendingFallbackFrom !== undefined) {
            this.#state = await this.#authority.state();
            await this.#publishFrom(this.#pendingFallbackFrom);
            this.#pendingFallbackFrom = undefined;
        }
    }

    get cursor() {
        const room = this;
        return {
            get group() {
                return room.state.group;
            },
            get nextTick() {
                return room.state.nextTick;
            },
        };
    }
    async startFirst(peer, started, reset) {
        const socket = peer.socket;
        try {
            const state = await this.open(peer.id);
            if (!state || !this.#context.isCurrent()) return;
            if (peer.socket !== socket || socket.readyState !== 1) return reset();
            const seed = crypto.getRandomValues(new Uint32Array(1))[0];
            started(seed);
            peer.admitted = true;
            peer.activation = 0;
            peer.streaming = sendRaidMessage(peer, {
                type: 'start',
                group: state.group,
                recovery: state,
                seed,
                tick: 0,
                activation: 0,
                admissions: [],
                events: [{ type: 'join', playerId: peer.id, tick: 0, meta: peer.meta }],
                snapshot: null,
                sequenceBase: peer.sequenceBase,
            });
            if (!peer.streaming) socket.close(1011, 'Raid start delivery failed');
        } catch {
            if (!this.#context.isCurrent()) return;
            socket.close(1011, 'Raid authority unavailable');
            reset();
        }
    }
    acceptSnapshot(peer, message, seed) {
        const recovery = this;
        const socket = peer.socket;
        const waiting = peer.waiting;
        if (waiting.accepting) return;
        waiting.accepting = true;
        const stillWaiting = () =>
            this.#context.isCurrent() && peer.socket === socket && peer.waiting === waiting;
        const reconnect = peer.admitted;
        recovery
            .control(
                reconnect ? 'online' : 'join',
                peer,
                RAID_JOIN_LEAD_TICKS,
                (control, state) => {
                    // The seat can disconnect while the scheduling transaction is in flight.
                    // Compensate the committed membership without creating a second seat.
                    peer.admitted = true;
                    peer.activation = control.tick;
                    if (!stillWaiting()) {
                        recovery
                            .control(reconnect ? 'offline' : 'leave', peer, 0, () => {})
                            .catch(() => {});
                        return;
                    }
                    this.#context.broadcast({ type: 'raid-host-authority', state });
                    peer.waiting = null;
                    peer.streaming = sendRaidMessage(peer, {
                        type: 'start',
                        group: state.group,
                        recovery: state,
                        seed: seed,
                        tick: message.tick,
                        activation: control.tick,
                        admissions: state.admissions ?? [],
                        events: [],
                        snapshot: message.snapshot,
                        sequenceBase: peer.sequenceBase,
                    });
                    if (!peer.streaming) socket.close(1011, 'Checkpoint delivery failed');
                },
                async (state) => {
                    if (!stillWaiting()) return false;
                    if (this.#context.joinClosed()) {
                        this.#context.reject(peer);
                        return false;
                    }
                    if (await this.#isUsableCheckpoint(message.tick, state)) return stillWaiting();
                    // Old snapshots would start a new replica whose earlier journal tail it discards.
                    if (stillWaiting()) this.#context.retryCheckpoint(peer, waiting);
                    return false;
                },
            )
            .catch(() => {
                if (stillWaiting()) this.#context.reject(peer);
            });
    }

    #noteRtcReady(state) {
        if (!state || state.group.hostKind !== 'player' || state.rtcGrantedThrough !== undefined)
            return;
        const now = this.#context.now();
        if (now - this.#rtcReadySentAt < 250 || !this.#options.selectRtcVoters?.(state)) return;
        const host = this.#context.getPeer(state.group.hostId);
        if (
            host &&
            this.#context.isEligible(host.id) &&
            sendRaidMessage(host, {
                type: 'raid-host-rtc-ready',
                roomId: state.group.id,
                epoch: state.group.epoch,
            })
        ) {
            this.#rtcReadySentAt = now;
        }
    }

    receive(peer, message) {
        const recovery = this;
        if (!recovery || !peer.streaming || !message.type?.startsWith?.('raid-host-')) return false;
        if (message.type === 'raid-host-route') {
            if (this.#context.isEligible(peer.id)) this.#signal?.receive(peer.id, message.envelope);
            return true;
        }
        if (message.type === 'raid-host-link-quality') {
            if (this.#context.isEligible(peer.id)) {
                this.#options.submitLinkQuality?.(
                    recovery.state.group.id,
                    peer.id,
                    message.report,
                    recovery.state,
                );
                this.#noteRtcReady(recovery.state);
            }
            return true;
        }
        if (message.type === 'raid-host-liveness') {
            const socket = peer.socket;
            const group = this.#state?.group;
            const now = this.#context.now();
            if (
                group?.hostKind === 'player' &&
                group.hostId === peer.id &&
                group.id === message.groupId &&
                group.epoch === message.epoch &&
                Number.isSafeInteger(message.sequence) &&
                message.sequence > 0 &&
                Number.isSafeInteger(message.observedTick) &&
                message.observedTick >= 0 &&
                now - (peer.lastLivenessAt ?? -Infinity) >= 75
            ) {
                peer.lastLivenessAt = now;
                // A delayed queued pulse is not evidence the simulation is still live.
                void this.#run(() => {
                    if (
                        peer.socket === socket &&
                        this.#context.isEligible(peer.id) &&
                        this.#context.now() - now <= 150
                    ) {
                        return this.#authority.renewLiveness(peer.id, message);
                    }
                }).catch(() => {});
            }
            return true;
        }
        if (message.type === 'raid-host-rtc-report') {
            if (this.#context.isEligible(peer.id)) {
                const report = parseRaidRtcReport(message);
                if (report) this.#failover.acceptRtcReport?.(peer.id, report);
            }
            return true;
        }
        if (!RaidRoomConnection.validRecoveryRequestId(message.id)) return true;
        const socket = peer.socket;
        const reply = (result) => {
            if (peer.socket === socket && this.#context.isCurrent()) {
                sendRaidMessage(peer, { type: 'raid-host-reply', id: message.id, result });
            }
        };
        if (message.type === 'raid-host-rtc-window') {
            const group = this.#state?.group;
            if (
                group?.hostId !== peer.id ||
                group.epoch !== message.epoch ||
                !this.#context.isEligible(peer.id) ||
                !this.#options.selectRtcVoters
            ) {
                reply({ status: 'fenced' });
                return true;
            }
            const current = this.#state.rtcVoters;
            const candidates = this.#options.selectRtcVoters(this.#state);
            const voters = candidates?.length > (current?.length ?? 0) ? candidates : current;
            if (!voters) {
                reply({ status: 'waiting' });
                return true;
            }
            this.#run(async () => {
                if (peer.socket !== socket || !this.#context.isEligible(peer.id))
                    return { status: 'fenced' };
                const result = await this.#authority.grantRtcControlWindow(
                    peer.id,
                    message.epoch,
                    message.throughTick,
                    voters,
                );
                if (result.status === 'granted') this.#announceRtcWindow(result);
                return result;
            }).then(reply, () => reply({ status: 'retry' }));
            return true;
        }
        let request;
        if (message.type === 'raid-host-rtc-mirror') {
            const range = parseRaidRtcMirror(message.bytes);
            request = range
                ? this.#commitRtcMirror(peer.id, socket, range)
                : Promise.resolve({ status: 'invalid' });
        } else if (message.type === 'raid-host-commit')
            request = recovery.commit(peer.id, message.packet);
        else if (message.type === 'raid-host-catch-up')
            request = recovery.catchUp(message.tick, message.rtcRepair === true);
        else if (message.type === 'raid-host-fallback-input')
            request = recovery.fallbackInput(peer.id, message.packet);
        else return true;
        request.then(reply, () =>
            reply({
                status: ['raid-host-commit', 'raid-host-rtc-mirror'].includes(message.type)
                    ? 'retry'
                    : 'invalid',
            }),
        );
        return true;
    }

    open(playerId) {
        return this.#run(async () => {
            this.#state = await this.#authority.open({
                id: this.#context.raidId,
                hostId: playerId,
                players: [playerId],
            });
            return this.#state;
        });
    }

    control(type, player, lead, committed, canSchedule) {
        return this.#run(async () => {
            const state = await this.#authority.state();
            if (canSchedule && !(await canSchedule(state))) return;
            const tick = Math.max(
                state.nextTick + lead,
                state.rtcGrantedThrough ?? 0,
                player.activation,
            );
            const result = await this.#authority.scheduleControl(state.group.epoch, {
                type,
                playerId: player.id,
                tick,
                ...(type === 'join' ? { payload: player.meta } : {}),
                ...(type === 'join' || type === 'online'
                    ? { sequenceFloor: player.sequenceBase + 1 }
                    : {}),
            });
            if (result.status !== 'scheduled')
                throw Error('Raid membership rejected: ' + result.status);
            this.#state = await this.#authority.state();
            committed(result.control, this.#state);
        });
    }

    commit(peerId, packet) {
        return this.#run(async () => {
            if (!this.#context.isEligible(peerId) || this.#state?.rtcGrantedThrough !== undefined)
                return { status: 'fenced' };
            if (!Array.isArray(packet?.commands) || packet.commands.length > 256)
                return { status: 'invalid' };
            const commands = [];
            for (const command of packet.commands) {
                if (
                    !Array.isArray(command?.payload) ||
                    command.payload.length > RAID_NETWORK_SETTINGS.inputLimits.maxPayloadBytes ||
                    !command.payload.every(
                        (byte) => Number.isInteger(byte) && byte >= 0 && byte <= 255,
                    )
                ) {
                    return { status: 'invalid' };
                }
                commands.push({ ...command, payload: Uint8Array.from(command.payload) });
            }
            await this.#flushPublication();
            const commit = this.#prepareCommit(peerId, { ...packet, commands });
            if (!commit) return { status: 'invalid' };
            const result = await commit;
            if (result.record && !this.#closed) {
                // The receipt is idempotent, but a failed state refresh must not lose fan-out.
                this.#pendingPublication = { status: 'batch', ...result.record };
                await this.#flushPublication();
            }
            return {
                status: result.status,
                receipt: result.receipt,
                nextTick: result.nextTick,
                ...(result.canonicalPacket
                    ? {
                          canonicalPacket: this.#record({
                              status: 'batch',
                              packet: result.canonicalPacket,
                          }).packet,
                          suppressed: result.suppressed,
                      }
                    : {}),
            };
        });
    }

    #commitRtcMirror(peerId, socket, range) {
        return this.#run(async () => {
            if (
                this.#context.getPeer(peerId)?.socket !== socket ||
                !this.#context.isEligible(peerId)
            )
                return { status: 'fenced' };
            await this.#flushPublication();
            const result = await this.#authority.commit(peerId, range.proposal, {
                rtcRange: range,
            });
            if (result.record && !this.#closed) {
                this.#pendingPublication = { status: 'batch', ...result.record, mirrorOnly: true };
                await this.#flushPublication();
            }
            return { status: result.status, receipt: result.receipt, nextTick: result.nextTick };
        });
    }

    #prepareCommit(peerId, packet) {
        try {
            // GameKit validates the packet synchronously before opening its storage transaction.
            return this.#authority.commit(peerId, packet);
        } catch (error) {
            if (!(error instanceof TypeError)) throw error;
            return null;
        }
    }

    catchUp(tick, rtcRepair = false) {
        return this.#run(async () => {
            const first = this.#record(await this.#authority.readCatchUp(tick));
            if (!rtcRepair || first.status === 'checkpoint-required') return first;
            const state = this.#state;
            if (state?.rtcGrantedThrough === undefined) return first;
            const following = [];
            if (first.status === 'batch') {
                let cursor = first.packet.toTick;
                for (let i = 1; i < RTC_CATCH_UP_BATCHES && cursor < state.nextTick; i++) {
                    const next = this.#record(await this.#authority.readCatchUp(cursor));
                    if (next.status !== 'batch' || next.packet.fromTick !== cursor) break;
                    following.push(next);
                    cursor = next.packet.toTick;
                }
            }
            // A reconnecting browser may have missed the last full window grant.
            // Return the authenticated mirror boundary once as it catches up,
            // not one extra RTC-independent broadcast per simulation tick.
            return { ...first, following, rtcWindow: state };
        });
    }

    async #isUsableCheckpoint(tick, state) {
        if (!Number.isSafeInteger(tick) || tick < state.baseTick || tick > state.nextTick) {
            return false;
        }
        const result = await this.#authority.readCatchUp(tick);
        return (
            result.status === 'caught-up' ||
            (result.status === 'batch' &&
                result.group.id === state.group.id &&
                result.group.epoch === state.group.epoch)
        );
    }

    pulse(due) {
        this.#countSeals(due);
        this.#pulsePending ??= this.#run(async () => {
            await this.#flushPublication();
            const seals = this.#pendingSeals;
            this.#pendingSeals = 0;
            this.#state = await this.#failover.reconcile();
            if (seals > 0 && this.#state?.group.hostKind === 'server') {
                const packet = await this.#failover.sealDue(seals);
                if (packet) {
                    this.#pendingFallbackFrom = packet.fromTick;
                    await this.#flushPublication();
                }
            }
        }).finally(() => {
            this.#pulsePending = undefined;
        });
        return this.#pulsePending;
    }

    fallbackInput(playerId, packet) {
        return this.#run(() => {
            if (this.#state?.group.hostKind !== 'server' || !this.#context.isEligible(playerId)) {
                return { status: 'fenced' };
            }
            if (
                !Array.isArray(packet?.payload) ||
                packet.payload.length > 1024 ||
                !packet.payload.every((byte) => Number.isInteger(byte) && byte >= 0 && byte <= 255)
            ) {
                throw Error('Invalid raid fallback input');
            }
            const accepted = this.#failover.receiveFallbackInput(playerId, {
                ...packet,
                payload: Uint8Array.from(packet.payload),
            });
            return {
                status: accepted === false || accepted === null ? 'rejected' : 'handled',
                accepted,
            };
        });
    }

    dispose() {
        this.#closed = true;
        this.#failover.dispose();
    }
}

export function createRaidHostRecovery(options, context) {
    return new RaidHostRecovery(options, context);
}

export class RaidRoomConnection {
    #context;
    #generation = 0;
    constructor(context) {
        this.#context = context;
    }
    connect(socket, admission) {
        const context = this.#context;
        const seats = context.getSeats();
        const { ticket, resume = false } = admission ?? {};
        const seat = resume ? seats.tryResume(ticket) : seats.claim(ticket);
        if (seat?.status === 'already-connected') {
            socket.close(CHANNEL_JOIN_CLOSE_CODES.retryLater, 'Seat still connected');
            return;
        }
        if (!seat || seat.status === 'invalid-session') {
            socket.close(CHANNEL_JOIN_CLOSE_CODES.invalidSession, 'Invalid seat');
            return;
        }
        let peer = resume ? context.peers.get(ticket) : null;
        if (resume && (!peer?.admitted || !context.isOpen() || context.joinClosed())) {
            seats.disconnect(ticket, seat.connection, { hold: false });
            socket.close(CHANNEL_JOIN_CLOSE_CODES.invalidSession, 'Session expired');
            return;
        }
        if (!peer) {
            peer = {
                id: context.uuid(),
                ticket,
                admitted: false,
                activation: 0,
                meta: null,
                emoteSent: 0,
                nextEmoteAt: -Infinity,
            };
            context.peers.set(ticket, peer);
        }
        peer.socket = socket;
        // New HUD instances may start at sequence 1. Keep the seat's outbound order
        // and cooldown intact for players who stayed connected.
        peer.emoteReceived = 0;
        peer.connection = seat.connection;
        peer.sequenceBase = ++this.#generation * 1000000000;
        peer.streaming = false;
        peer.expires = context.now() + RAID_CHANNELS.joinTimeoutMs;
        bindRaidSocket(socket, peer, seat.connection, {
            receive: (data) => context.receive(peer, data),
            onDisconnect: () => context.remove(peer),
            onDiagnostic: context.onDiagnostic,
            nextTick: context.nextTick,
        });
        sendRaidMessage(peer, {
            type: 'welcome',
            ...RAID_COMPATIBILITY,
            playerId: peer.id,
            ticket,
            channel: admission.channel,
        });
    }
    findWaiting(donorId, messageId) {
        return [...this.#context.peers.values()].find(
            (peer) => peer.waiting?.id === messageId && peer.waiting.donor === donorId,
        );
    }

    static validRecoveryRequestId(id) {
        return (
            (Number.isSafeInteger(id) && id > 0) ||
            (typeof id === 'string' && id.length > 0 && id.length <= 128)
        );
    }

    static isCheckpointFrame({ tick, snapshot }, nextTick) {
        return (
            Number.isSafeInteger(tick) &&
            tick >= 0 &&
            tick <= nextTick &&
            typeof snapshot === 'string' &&
            snapshot.length <= RAID_CHANNELS.snapshotBytes
        );
    }

    isEligible(peerId) {
        return [...this.#context.peers.values()].some(
            (peer) =>
                peer.id === peerId &&
                peer.admitted &&
                peer.streaming &&
                peer.socket?.readyState === 1 &&
                peer.activation <= this.#context.nextTick(),
        );
    }

    expire() {
        for (const peer of [...this.#context.peers.values()]) {
            if (
                peer.socket &&
                !peer.streaming &&
                (peer.waiting?.deadline ?? peer.expires) <= this.#context.now()
            ) {
                peer.socket.close(CHANNEL_JOIN_CLOSE_CODES.retryLater, 'Join timeout');
            }
            if (!peer.socket && peer.expires <= this.#context.now()) {
                if (this.#context.isOpen() && peer.admitted)
                    this.#context.membership(
                        'leave',
                        peer,
                        Math.max(this.#context.nextTick(), peer.activation),
                    );
                this.#context.peers.delete(peer.ticket);
            }
        }
    }
}

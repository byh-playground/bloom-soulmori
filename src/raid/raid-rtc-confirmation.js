import { RegionRtcConfirmation } from '../vendor/gamekit/multiplayer.js';

const WINDOW_TICKS = 10;
const RENEW_TICKS = 5;
const REQUEST_INTERVAL_MS = 200;
const STARTUP_RETRY_MS = 500;
const RETRY_MS = 50;
const MAX_MIRRORS = 8;

export class RaidRtcConfirmation {
    #playerId;
    #request;
    #send;
    #peerIds;
    #sendPeer;
    #publish;
    #confirmation;
    #state;
    #pending;
    #mirrors = new Map();
    #granting = false;
    #nextGrant = 0;
    #nextRetry = 0;
    #freeze = false;
    #uncertain = false;
    #readyHint = false;

    constructor({ playerId, request, send, peerIds, sendPeer, publish }) {
        this.#playerId = playerId;
        this.#request = request;
        this.#send = send;
        this.#peerIds = peerIds;
        this.#sendPeer = sendPeer;
        this.#publish = publish;
        this.#confirmation = new RegionRtcConfirmation({ playerId, send: sendPeer, publish });
    }

    assign(state) {
        const old = this.#state;
        if (
            old &&
            (state.nextTick < old.nextTick ||
                (state.rtcGrantedThrough ?? 0) < (old.rtcGrantedThrough ?? 0))
        )
            return;
        this.#state = state;
        this.#confirmation.adopt(state);
    }

    ready(message) {
        if (message.roomId !== this.#state?.group.id || message.epoch !== this.#state?.group.epoch)
            return false;
        this.#readyHint = true;
        return true;
    }

    extend(message) {
        return this.#confirmation.extend(message);
    }

    receive(peerId, bytes) {
        return this.#confirmation.receive(peerId, bytes);
    }

    freeze(message) {
        if (
            this.#freeze ||
            message.roomId !== this.#state?.group.id ||
            message.epoch !== this.#state.group.epoch
        )
            return false;
        this.close();
        const report = this.#confirmation.freeze(message);
        if (report) {
            this.#send({
                type: 'raid-host-rtc-report',
                ...report,
                ranges: report.ranges.map((range) => ({
                    ...range,
                    bytes: Array.from(range.bytes),
                })),
            });
        }
        return true;
    }

    close() {
        this.#freeze = true;
        this.#pending?.resolve({ status: 'fenced' });
        this.#pending = undefined;
        this.#mirrors.clear();
    }

    get active() {
        return this.#state.rtcGrantedThrough !== undefined;
    }

    get frozen() {
        return this.#freeze;
    }

    #grant(host, now) {
        if (this.#granting || now < this.#nextGrant) return;
        const { group, members } = this.#state;
        const online =
            members?.filter(({ status }) => status === 'online').length ?? group.players.length;
        if (
            !this.active &&
            !this.#uncertain &&
            (!this.#readyHint || this.#peerIds().length < Math.max(1, Math.min(2, online - 1)))
        )
            return;
        if (
            this.active
                ? this.#state.rtcGrantedThrough - host.confirmedNextTick > RENEW_TICKS
                : host.hasPendingSeal
        )
            return;
        this.#granting = true;
        this.#nextGrant = now + REQUEST_INTERVAL_MS;
        void this.#request('raid-host-rtc-window', {
            epoch: group.epoch,
            throughTick: host.confirmedNextTick + WINDOW_TICKS,
        })
            .then(
                (result) => {
                    if (this.#freeze) return;
                    if (result.status === 'granted') {
                        this.#uncertain = false;
                        this.assign(result);
                    } else if (!this.active && result.status === 'waiting') {
                        this.#uncertain = false;
                        this.#nextGrant = performance.now() + STARTUP_RETRY_MS;
                    } else if (!this.active && result.status !== 'fenced') {
                        this.#uncertain = true;
                    }
                },
                () => {
                    this.#uncertain = !this.active;
                },
            )
            .finally(() => {
                this.#granting = false;
            });
    }

    // The WebSocket stream preserves request order. Receipts free the mirror
    // buffer but never gate the already-visible RTC confirmation.
    #flushMirrors(now) {
        let flights = 0;
        for (const mirror of this.#mirrors.values()) {
            if (mirror.inFlight) {
                flights++;
                continue;
            }
            if (flights >= MAX_MIRRORS || now < mirror.retryAt) break;
            flights++;
            mirror.inFlight = true;
            void this.#request('raid-host-rtc-mirror', {
                bytes: btoa(String.fromCharCode(...mirror.bytes)),
            })
                .then(
                    (result) => {
                        if (result.status === 'committed') this.#mirrors.delete(mirror.fromTick);
                    },
                    () => {},
                )
                .finally(() => {
                    mirror.inFlight = false;
                    mirror.retryAt = performance.now() + RETRY_MS;
                });
        }
    }

    pulse(host, now) {
        if (this.#freeze) return;
        this.#flushMirrors(now);
        this.#grant(host, now);
        if (this.#pending && now >= this.#nextRetry) {
            this.#nextRetry = now + RETRY_MS;
            this.#confirmation.retry();
        }
        this.#settle();
    }

    #settle() {
        const pending = this.#pending;
        const proof = pending && this.#confirmation.take();
        if (!proof) return;
        this.#pending = undefined;
        const { packet } = proof.record;
        this.#mirrors.set(packet.fromTick, {
            bytes: proof.bytes,
            fromTick: packet.fromTick,
            retryAt: 0,
            inFlight: false,
        });
        for (const id of this.#peerIds()) this.#sendPeer(id, proof.frame);
        this.#publish(proof.record);
        pending.resolve({
            status: 'committed',
            canonicalPacket: packet,
            receipt: {
                groupId: packet.groupId,
                epoch: packet.epoch,
                fromTick: packet.fromTick,
                toTick: packet.toTick,
            },
        });
        this.#flushMirrors(performance.now());
    }

    target(from, target) {
        if (this.#freeze || (!this.active && (this.#granting || this.#uncertain))) return from;
        if (this.active) return Math.min(target, this.#state.rtcGrantedThrough);
        return target;
    }

    async commit(packet) {
        if (this.#freeze) return { status: 'fenced' };
        return new Promise((resolve, reject) => {
            const pending = { resolve, reject };
            this.#pending = pending;
            const fail = (error) => {
                if (this.#pending === pending) {
                    this.#pending = undefined;
                    reject(error);
                }
            };
            void this.#confirmation.propose(packet).then((sent) => {
                if (sent) this.#settle();
                else fail(new Error('RTC canonical confirmation is waiting for a valid window'));
            }, fail);
        });
    }
}

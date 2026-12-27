import * as gamekit from '../../vendor/gamekit/multiplayer.js';
import { RAID_NETWORK_SETTINGS } from '../network-settings.js';

const PROBE_PERIOD_MS = 240;
const MAX_SAMPLE_AGE_MS = 800;
const MAX_PROBE_RTT_MS = 600;

export class MeshAuthorityTiming {
    #clock;
    #group;
    #send;
    #now;
    #outstanding = null;
    #previousProbe = -Infinity;
    #lastSample = null;
    #rejectSamples = 0;
    #rejectedOffers = 0;
    #lastOffer = null;
    #awaitingSafeOffer = false;
    static forSocket(options) {
        return options.socket.meshClock ? new MeshAuthorityTiming(options) : null;
    }
    constructor({
        group,
        send,
        now = () => performance.now(),
        makeClock = gamekit.createAuthorityTickClock,
    }) {
        if (typeof makeClock !== 'function')
            throw new Error('Mesh authority clock requires the verified GameKit timing adapter');
        this.#group = group;
        this.#send = send;
        this.#now = now;
        this.#clock = makeClock({
            epoch: group.epoch,
            tickRate: RAID_NETWORK_SETTINGS.tickRate,
            reservationWindowTicks: RAID_NETWORK_SETTINGS.inputLimits.reservationWindowTicks,
            maxSampleAgeMs: MAX_SAMPLE_AGE_MS,
            maxRttMs: MAX_PROBE_RTT_MS,
        });
    }
    advance(at = this.#now()) {
        if (at - this.#previousProbe < PROBE_PERIOD_MS) return;
        if (this.#outstanding !== null && at - this.#outstanding <= MAX_PROBE_RTT_MS) return;
        // This is phase metadata, not input relay/ACK and never gates a seal.
        this.#previousProbe = this.#outstanding = at;
        this.#send({ type: 'ping', at });
    }
    observe({ at, authority }, receivedAtMs = this.#now()) {
        if (at !== this.#outstanding || authority?.epoch !== this.#group.epoch) {
            this.#rejectSamples++;
            return false;
        }
        this.#outstanding = null;
        const ok = this.#clock.observe({
            epoch: authority.epoch,
            tick: authority.tick,
            sentAtMs: at,
            receivedAtMs,
        });
        if (ok) this.#lastSample = receivedAtMs;
        else this.#rejectSamples++;
        return ok;
    }
    ready(at = this.#now()) {
        return this.#lastSample !== null && at - this.#lastSample <= MAX_SAMPLE_AGE_MS;
    }
    diagnostics(at = this.#now()) {
        return {
            usable: this.ready(at) && !this.#awaitingSafeOffer,
            sampleAgeMs: this.#lastSample === null ? null : at - this.#lastSample,
            rejectedSamples: this.#rejectSamples,
            rejectedOffers: this.#rejectedOffers,
            lastOffer: this.#lastOffer,
        };
    }
    resolveReservationTick(demand) {
        const at = this.#now();
        const tick = this.ready(at) ? this.#clock.resolveTick(demand, at) : null;
        this.#lastOffer = {
            requestedTick: tick,
            localHead: demand.localTick,
            lastKnownSeal: demand.sealedThrough,
            sampleAgeMs: this.#lastSample === null ? null : at - this.#lastSample,
        };
        this.#awaitingSafeOffer = tick === null;
        if (this.#awaitingSafeOffer) this.#rejectedOffers++;
        return tick;
    }
    resolvePredictionTarget({ nowMs, confirmedBoundary, maxTargetTick }) {
        if (!this.ready(nowMs)) return null;
        const tick = this.#clock.readEstimate(nowMs)?.estimatedNextTick;
        if (!Number.isFinite(tick)) return null;
        const adaptive = Math.floor(tick) + RAID_NETWORK_SETTINGS.rollback.primeHeadroomTicks;
        return Math.min(maxTargetTick, Math.max(confirmedBoundary, adaptive));
    }
}

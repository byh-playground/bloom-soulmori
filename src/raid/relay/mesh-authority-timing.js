import * as gamekit from '../../vendor/gamekit/multiplayer.js';
import { RAID_NETWORK_SETTINGS } from '../network-settings.js';

const PROBE_PERIOD_MS = 240;
const MAX_SAMPLE_AGE_MS = 800;
const MAX_PROBE_RTT_MS = 600;

export function createMeshAuthorityTiming({
    socket,
    group,
    send,
    now = () => performance.now(),
    makeClock = gamekit.createAuthorityTickClock,
}) {
    if (!socket.meshClock) return null;
    if (typeof makeClock !== 'function')
        throw new Error('Mesh authority clock requires the verified GameKit timing adapter');
    const clock = makeClock({
        epoch: group.epoch,
        tickRate: RAID_NETWORK_SETTINGS.tickRate,
        reservationWindowTicks: RAID_NETWORK_SETTINGS.inputLimits.reservationWindowTicks,
        maxSampleAgeMs: MAX_SAMPLE_AGE_MS,
        maxRttMs: MAX_PROBE_RTT_MS,
    });
    let outstanding = null;
    let previousProbe = -Infinity;
    let lastSample = null;
    let rejectSamples = 0;
    let rejectedOffers = 0;
    let lastOffer = null;
    let awaitingSafeOffer = false;
    const fresh = (at = now()) => lastSample !== null && at - lastSample <= MAX_SAMPLE_AGE_MS;
    return {
        advance(at = now()) {
            if (at - previousProbe < PROBE_PERIOD_MS) return;
            if (outstanding !== null && at - outstanding <= MAX_PROBE_RTT_MS) return;
            // This is phase metadata, not input relay/ACK and never gates a seal.
            previousProbe = outstanding = at;
            send({ type: 'ping', at });
        },
        observe({ at, authority }, receivedAtMs = now()) {
            if (at !== outstanding || authority?.epoch !== group.epoch) {
                rejectSamples++;
                return false;
            }
            outstanding = null;
            const ok = clock.observe({
                epoch: authority.epoch,
                tick: authority.tick,
                sentAtMs: at,
                receivedAtMs,
            });
            if (ok) lastSample = receivedAtMs;
            else rejectSamples++;
            return ok;
        },
        ready: fresh,
        diagnostics(at = now()) {
            return {
                usable: fresh(at) && !awaitingSafeOffer,
                sampleAgeMs: lastSample === null ? null : at - lastSample,
                rejectedSamples: rejectSamples,
                rejectedOffers,
                lastOffer,
            };
        },
        resolveReservationTick(demand) {
            const at = now();
            const tick = fresh(at) ? clock.resolveTick(demand, at) : null;
            lastOffer = {
                requestedTick: tick,
                localHead: demand.localTick,
                lastKnownSeal: demand.sealedThrough,
                sampleAgeMs: lastSample === null ? null : at - lastSample,
            };
            awaitingSafeOffer = tick === null;
            if (awaitingSafeOffer) rejectedOffers++;
            return tick;
        },
        resolvePredictionTarget({ nowMs, confirmedBoundary, maxTargetTick }) {
            if (!fresh(nowMs)) return null;
            const tick = clock.readEstimate(nowMs)?.estimatedNextTick;
            if (!Number.isFinite(tick)) return null;
            const adaptive = Math.floor(tick) + RAID_NETWORK_SETTINGS.rollback.primeHeadroomTicks;
            return Math.min(maxTargetTick, Math.max(confirmedBoundary, adaptive));
        },
    };
}

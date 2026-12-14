import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

function canonical(value) {
    if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
    if (value && typeof value === 'object') {
        return (
            '{' +
            Object.keys(value)
                .sort()
                .map((key) => JSON.stringify(key) + ':' + canonical(value[key]))
                .join(',') +
            '}'
        );
    }
    return JSON.stringify(value);
}

function fingerprint(value) {
    return createHash('sha256').update(canonical(value)).digest('hex');
}

function checkedFingerprints(checkpoints, tick, labels) {
    return checkpoints.map((checkpoint, i) => {
        assert.equal(checkpoint?.tick, tick, labels[i] + ' returned a different confirmed tick');
        assert.ok(
            checkpoint.state && typeof checkpoint.state === 'object',
            labels[i] + ' returned no simulation state',
        );
        return fingerprint(checkpoint.state);
    });
}

async function compareAtConfirmedTick(peers, labels, phase, leadTicks, attempts) {
    for (let i = 0; i < attempts; i++) {
        const ticks = await Promise.all(peers.map((peer) => peer.currentTick()));
        assert.ok(ticks.every((tick) => Number.isSafeInteger(tick) && tick >= 0));
        const target = Math.max(...ticks) + leadTicks * (i + 1);
        const snapshots = await Promise.all(peers.map((peer) => peer.capture(target)));
        // A backgrounded browser can process a batch past the target. Never compare
        // its latest state with another client's older state.
        if (snapshots.some((sample) => sample === null)) continue;
        const [baseline, candidate] = checkedFingerprints(snapshots, target, labels);
        if (baseline !== candidate) {
            throw Error(
                phase +
                    ': state mismatch at confirmed tick ' +
                    target +
                    ' (' +
                    labels[0] +
                    ' ' +
                    baseline +
                    ', ' +
                    labels[1] +
                    ' ' +
                    candidate +
                    ')',
            );
        }
        return { phase, tick: target, sha256: baseline };
    }
    throw Error(
        phase + ': no exact common confirmed tick was captured after ' + attempts + ' attempts',
    );
}

async function verifyRoster(peers, seatIds) {
    await Promise.all(peers.map((peer) => peer.waitForRoster(seatIds)));
    const actual = await Promise.all(peers.map((peer) => peer.seat()));
    actual.forEach((id, index) =>
        assert.equal(id, seatIds[index], 'client did not reclaim its original seat'),
    );
}

/**
 * Adapter: open() joins the real game; seat(), waitForRoster(ids), move(),
 * currentTick(), capture(tick), reconnect(), and checkErrors(). capture returns
 * {tick, state} for an exact confirmed JSON snapshot, or null only if skipped.
 * The caller owns isolated infrastructure, adapter timeouts and cleanup.
 */
export async function runMixedCompatibility({
    baseline,
    candidate,
    leadTicks = 55,
    captureAttempts = 3,
    checkpoint = () => {},
}) {
    assert.ok(Number.isSafeInteger(leadTicks) && leadTicks > 0);
    assert.ok(Number.isSafeInteger(captureAttempts) && captureAttempts > 0);
    const peers = [baseline, candidate];
    const labels = ['baseline', 'candidate'];
    for (const peer of peers) await peer.open();
    const seats = await Promise.all(peers.map((peer) => peer.seat()));
    assert.ok(
        seats.every((id) => typeof id === 'string' && id),
        'missing player seat',
    );
    assert.notEqual(seats[0], seats[1], 'clients were assigned the same seat');
    await verifyRoster(peers, seats);
    const movement = [];
    for (const [index, peer] of peers.entries()) {
        const distance = await peer.move();
        assert.ok(Number.isFinite(distance) && distance > 0, labels[index] + ' did not move');
        movement.push({ client: labels[index], distance });
    }
    const compare = async (phase) => {
        const sample = await compareAtConfirmedTick(
            peers,
            labels,
            phase,
            leadTicks,
            captureAttempts,
        );
        checkpoint(sample);
        return sample;
    };
    const samples = [await compare('after-input')];
    for (const [index, peer] of peers.entries()) {
        await peer.reconnect();
        await verifyRoster(peers, seats);
        samples.push(await compare(labels[index] + '-rejoined'));
    }
    await Promise.all(peers.map((peer) => peer.checkErrors()));
    return { movement, samples, rejoined: labels };
}

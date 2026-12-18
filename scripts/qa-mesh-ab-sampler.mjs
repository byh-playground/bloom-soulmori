// Standalone trace summarizer for a matched Star-vs-Mesh run. Nothing here is game runtime.
const labels = {
    provisionReceive: 'dispatchToRemoteProvisionalReceive',
    specApply: 'dispatchToRemoteSpecApply',
    firstApply: 'dispatchToRemoteFirstApply',
    render: 'dispatchToRemoteRender',
    sealReceive: 'sealToReceive',
    sealApply: 'sealToApply',
};
function summary(values) {
    const sorted = values.toSorted((a, b) => a - b);
    const quantile = (p) => (sorted.length ? sorted[Math.ceil(p * sorted.length) - 1] : null);
    return {
        n: sorted.length,
        p50: quantile(0.5),
        p95: quantile(0.95),
        p99: quantile(0.99),
        max: sorted.at(-1) ?? null,
    };
}
const tuple = (...parts) => JSON.stringify(parts);
const routeOf = (from, to, host) =>
    from === host || to === host ? 'hostInvolved' : 'guestToGuest';
function insist(ok, message) {
    if (!ok) throw Error(message);
}
function unique(map, key, event) {
    insist(!map.has(key), 'Duplicate ' + event.kind + ' ' + key);
    map.set(key, event);
}
function first(map, key, event) {
    if (!map.has(key) || map.get(key).at > event.at) map.set(key, event);
}
function stream(events) {
    const accepted = events
        .filter((e) => e.kind === 'accepted')
        .map(({ tick, order, commandId, digest }) => {
            insist(
                Number.isInteger(tick) &&
                    Number.isInteger(order) &&
                    typeof commandId === 'string' &&
                    typeof digest === 'string' &&
                    digest.length > 0,
                'Invalid canonical command',
            );
            return { tick, order, commandId, digest };
        })
        .sort((a, b) => a.tick - b.tick || a.order - b.order);
    insist(
        new Set(accepted.map(({ tick, order }) => tuple(tick, order))).size === accepted.length,
        'Duplicate canonical command slot',
    );
    return accepted;
}
function metrics(run) {
    const { config, events } = run;
    const { peers, host, durationMs, clock, firstTick, lastTick } = config;
    insist(
        new Set(peers).size === peers.length && peers.length >= 2 && peers.includes(host),
        'Invalid seats',
    );
    insist(
        durationMs > 0 &&
            Number.isInteger(firstTick) &&
            Number.isInteger(lastTick) &&
            lastTick >= firstTick,
        'Invalid measurement window',
    );
    insist(
        clock?.domain === 'same-page-monotonic' ||
            (clock?.domain === 'calibrated-monotonic' &&
                Number.isFinite(clock?.errorBoundMs) &&
                clock.errorBoundMs >= 0),
        'Cross-peer timing requires an explicit common or calibrated clock',
    );
    const indexes = Object.fromEntries(
        ['dispatch', 'seal', ...Object.keys(labels)].map((name) => [name, new Map()]),
    );
    const byPeer = Object.fromEntries(
        peers.map((p) => [p, { queue: [], rollback: [], cpu: [], txBytes: 0 }]),
    );
    const lanes = {};
    const hashes = new Map();
    for (const event of events) {
        const { kind, at, peer, commandId, tick, depth, cpuMs, bytes, lane, count, digest } = event;
        insist(Number.isFinite(at) && peers.includes(peer), 'Bad time or peer: ' + kind);
        if (kind === 'dispatch') {
            insist(
                typeof commandId === 'string' &&
                    commandId.length > 0 &&
                    Number.isInteger(tick) &&
                    typeof digest === 'string' &&
                    digest.length > 0,
                'Missing dispatch ID, tick, or digest',
            );
            unique(indexes.dispatch, commandId, event);
        } else if (kind === 'seal') {
            insist(
                peer === host && Number.isInteger(tick),
                'Seal must come from host at exact tick',
            );
            if (tick >= firstTick && tick <= lastTick) unique(indexes.seal, tick, event);
        } else if (kind in labels) {
            const isSeal = kind.startsWith('seal');
            if (isSeal && (!Number.isInteger(tick) || tick < firstTick || tick > lastTick))
                continue;
            if (!isSeal)
                insist(typeof commandId === 'string' && commandId.length > 0, 'Missing applied ID');
            // Reconciliation replay can apply the same command more than once. Only first application counts.
            first(indexes[kind], tuple(isSeal ? tick : commandId, peer), event);
        } else if (kind === 'rollback') {
            insist(
                Number.isInteger(depth) && depth >= 1 && Number.isFinite(cpuMs) && cpuMs >= 0,
                'Bad rollback',
            );
            byPeer[peer].rollback.push(depth);
            byPeer[peer].cpu.push(cpuMs);
        } else if (kind === 'backlog') {
            insist(Number.isInteger(count) && count >= 0, 'Bad backlog');
            byPeer[peer].queue.push(count);
        } else if (kind === 'tx') {
            insist(
                Number.isInteger(bytes) && bytes > 0 && typeof lane === 'string' && lane.length > 0,
                'Bad send',
            );
            byPeer[peer].txBytes += bytes;
            lanes[lane] = (lanes[lane] ?? 0) + bytes;
        } else if (kind === 'stateHash') {
            insist(
                Number.isInteger(tick) && typeof digest === 'string' && digest.length > 0,
                'Bad hash',
            );
            unique(hashes, tuple(tick, peer), event);
        } else insist(kind === 'accepted', 'Unknown event ' + kind);
    }
    const timing = {};
    const times = {};
    const paths = {};
    const resolutionMs = clock.errorBoundMs ?? 0;
    for (const [kind, label] of Object.entries(labels)) {
        const isSeal = kind.startsWith('seal');
        const source = isSeal ? indexes.seal : indexes.dispatch;
        const pairs = new Map();
        const pathPairs = { hostInvolved: new Map(), guestToGuest: new Map() };
        const pathExpected = { hostInvolved: 0, guestToGuest: 0 };
        const observed = indexes[kind];
        for (const [key, start] of source) {
            for (const peer of peers) {
                if (peer === start.peer) continue;
                const pair = tuple(key, peer);
                const route = routeOf(start.peer, peer, host);
                pathExpected[route]++;
                const end = observed.get(pair);
                if (!end) continue;
                let ms = end.at - start.at;
                insist(ms >= -resolutionMs, 'Negative latency exceeds clock error: ' + pair);
                if (ms < 0) ms = 0;
                pairs.set(pair, ms);
                pathPairs[route].set(pair, ms);
            }
        }
        const expected = source.size * (peers.length - 1);
        times[label] = pairs;
        paths[label] = pathPairs;
        timing[label] = {
            ...summary([...pairs.values()]),
            expected,
            missing: expected - pairs.size,
            byRoute: Object.fromEntries(
                Object.entries(pathPairs).map(([route, map]) => [
                    route,
                    {
                        ...summary([...map.values()]),
                        expected: pathExpected[route],
                        missing: pathExpected[route] - map.size,
                    },
                ]),
            ),
        };
    }
    const requiredHashes = config.hashTicks ?? [lastTick];
    insist(requiredHashes.length > 0, 'No hash checkpoints requested');
    const state = requiredHashes.map((tick) => {
        const digests = peers.map((peer) => hashes.get(tuple(tick, peer))?.digest ?? null);
        return {
            tick,
            digest: digests.every((h) => h !== null && h === digests[0]) ? digests[0] : null,
        };
    });
    const queue = Object.fromEntries(peers.map((p) => [p, summary(byPeer[p].queue)]));
    const rollbacks = Object.fromEntries(
        peers.map((p) => [
            p,
            {
                count: byPeer[p].rollback.length,
                depth: summary(byPeer[p].rollback),
                cpuMs: summary(byPeer[p].cpu),
                cpuTotalMs: byPeer[p].cpu.reduce((a, b) => a + b, 0),
            },
        ]),
    );
    const bytesByPeer = Object.fromEntries(peers.map((p) => [p, byPeer[p].txBytes]));
    const room = Object.values(bytesByPeer).reduce((a, b) => a + b, 0);
    const tx = {
        bytesByLane: lanes,
        bytesByPeer,
        roomBytes: room,
        hostBytes: bytesByPeer[host],
        roomAppMbps: (0.008 * room) / durationMs,
        hostAppMbps: (0.008 * bytesByPeer[host]) / durationMs,
    };
    return {
        timing,
        times,
        paths,
        state,
        queue,
        rollbacks,
        tx,
        durationMs,
        resolutionMs,
        sealCount: indexes.seal.size,
        accepted: stream(events),
        dispatch: [...indexes.dispatch.values()]
            .map(({ commandId, peer, tick, digest }) => ({ commandId, peer, tick, digest }))
            .sort((a, b) => a.commandId.localeCompare(b.commandId)),
    };
}
export function compareMeshAndStar(star, mesh) {
    insist(star.mode === 'star' && mesh.mode === 'mesh', 'Incorrect arm labels');
    const stableFields = [
        'replay',
        'seed',
        'peers',
        'host',
        'tps',
        'impairment',
        'firstTick',
        'lastTick',
        'hashTicks',
        'durationMs',
    ];
    for (const k of stableFields) {
        if (k !== 'hashTicks')
            insist(star.config[k] != null && mesh.config[k] != null, 'Missing config: ' + k);
        insist(
            JSON.stringify(star.config[k]) === JSON.stringify(mesh.config[k]),
            'Unmatched config: ' + k,
        );
    }
    const a = metrics(star),
        b = metrics(mesh);
    const equal = (x, y) => JSON.stringify(x) === JSON.stringify(y);
    const parity = {
        sameScheduledDispatches: a.dispatch.length > 0 && equal(a.dispatch, b.dispatch),
        sameCanonicalStream: equal(a.accepted, b.accepted),
        sameState: a.state.every(({ digest }) => digest !== null) && equal(a.state, b.state),
        completeSeals:
            a.sealCount === star.config.lastTick - star.config.firstTick + 1 &&
            a.sealCount === b.sealCount,
    };
    function comparePairs(starPairs, meshPairs, expected) {
        const deltas = [...starPairs]
            .filter(([id]) => meshPairs.has(id))
            .map(([id, ms]) => meshPairs.get(id) - ms);
        return {
            ...summary(deltas),
            coverage: {
                expected,
                both: deltas.length,
                starOnly: starPairs.size - deltas.length,
                meshOnly: meshPairs.size - deltas.length,
                neither: Math.max(0, expected - (starPairs.size + meshPairs.size - deltas.length)),
            },
            resolutionBoundMs: a.resolutionMs + b.resolutionMs,
        };
    }
    const pairedMeshMinusStarMs = Object.fromEntries(
        Object.keys(a.times).map((key) => [
            key,
            {
                ...comparePairs(a.times[key], b.times[key], a.timing[key].expected),
                byRoute: Object.fromEntries(
                    Object.keys(a.paths[key]).map((route) => [
                        route,
                        comparePairs(
                            a.paths[key][route],
                            b.paths[key][route],
                            a.timing[key].byRoute[route].expected,
                        ),
                    ]),
                ),
            },
        ]),
    );
    const report = ({ times: _, paths: _paths, dispatch, accepted, ...rest }) => ({
        ...rest,
        dispatched: dispatch.length,
        accepted: accepted.length,
    });
    return {
        promotableParity: Object.values(parity).every(Boolean),
        parity,
        star: report(a),
        mesh: report(b),
        pairedMeshMinusStarMs,
    };
}

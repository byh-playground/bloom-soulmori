import { createBrowserMeshCarrier } from './browser-mesh-carrier.js';
import { isBrowserRaidChannel, raidTransportKind } from './raid-transport-route.js';

const WORKER = Object.freeze({});
const STAR = Object.freeze({
    mode: 'prefer',
    freshNegotiationFallback: WORKER,
});

const CARRIERS = Object.freeze([
    Object.freeze({
        kind: 'mesh',
        mode: 'mesh-preview',
        explicitQuery: 'mesh-preview',
        create: createBrowserMeshCarrier,
    }),
]);

// Credentials choose the same authority namespace; only a fresh Star dial may retry elsewhere.
export function selectBrowserRaidCarrier(credentials, query) {
    const carrier = CARRIERS.find((entry) =>
        credentials
            ? raidTransportKind(credentials.channel) === entry.kind
            : query.get('browserStar') === entry.explicitQuery,
    );
    if (carrier) return carrier;
    return credentials && !isBrowserRaidChannel(credentials.channel) ? WORKER : STAR;
}

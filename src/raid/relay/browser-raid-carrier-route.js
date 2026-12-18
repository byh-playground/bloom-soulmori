import { createBrowserMeshCarrier } from './browser-mesh-carrier.js';
import { requestedRaidTransport } from './raid-transport-route.js';

const WORKER = Object.freeze({ mode: 'wss' });
const STAR = Object.freeze({ mode: 'prefer', freshNegotiationFallback: WORKER });
const MESH = Object.freeze({
    mode: 'mesh',
    create: createBrowserMeshCarrier,
    freshNegotiationFallback: STAR,
});
const MESH_DIAGNOSTIC = Object.freeze({
    mode: 'mesh-preview',
    create: createBrowserMeshCarrier,
});
const CARRIERS = Object.freeze({ wss: WORKER, star: STAR, mesh: MESH });

// The server and browser choose the same namespace. An issued ticket always wins.
export function selectBrowserRaidCarrier(credentials, query) {
    const requested = query.get('browserStar');
    const kind = requestedRaidTransport({ ...credentials, requested });
    return kind === 'mesh' && requested === 'mesh-preview' ? MESH_DIAGNOSTIC : CARRIERS[kind];
}

export function nextFreshRaidCarrier(carrier, { credentials, signal, error, rtcFailure }) {
    if (credentials || signal?.aborted || !(error instanceof rtcFailure)) return null;
    return carrier.freshNegotiationFallback ?? null;
}

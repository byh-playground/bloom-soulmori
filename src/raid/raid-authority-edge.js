const UNSENT_EDGE_MAX_AGE_MS = 180;

// Only the opt-in clock path may defer a never-sent edge, at most one per seat.
// The original authority protocol and all already-sent input are untouched.
export function processAuthorityEdge(online, state, payload, sentHeld, now = performance.now()) {
    if (state.pendingAuthorityEdge) retryAuthorityEdge(online, state, now);
    if (!state.pendingAuthorityEdge && sentHeld && online.submit(payload)) return true;
    if (!online.connection.authorityClockActive) return false;
    state.pendingAuthorityEdge ??= {
        payload: payload.slice(),
        expires: now + UNSENT_EDGE_MAX_AGE_MS,
    };
    return false;
}

export function retryAuthorityEdge(online, state, now = performance.now()) {
    const pending = state.pendingAuthorityEdge;
    if (!pending) return false;
    if (state.hidden || now >= pending.expires) {
        state.pendingAuthorityEdge = null;
        return false;
    }
    if (state.pendingHeld || !online.ready || !online.submit(pending.payload)) return false;
    state.pendingAuthorityEdge = null;
    return true;
}

# Mesh preview: inputs are immediate, authority is singular

This is a stacked experimental preview. No-query public Play stays browser Star. Only a local preview Worker started with SOULMORI_BROWSER_MESH_PREVIEW=1 and an explicit browserStar=mesh-preview query selects the separate mesh namespace. The clock proof also opts in to meshClock=1 and uses an exact GameKit source build in disposable CI. Public dependency and deployment config remain untouched.

## Three clocks, three responsibilities

1. **Authority clock:** the existing RegionInputHost advances one exclusive boundary at 20 TPS. This is the definition of the shared future. It continues through a host player's own local rollback; host world/render head is not the clock.
2. **Client speculative clock:** each client renders and predicts ahead under the same rollback/window/CPU protections. An authenticated pong from the existing owner socket conveys its epoch and nextTick. By correlating one outstanding probe with local monotonic send/receive times, a client estimates current authoritative phase without assuming wall-clock agreement. The estimate is advisory, bounded, and expires. Pacing never rewinds merely because a probe corrected phase. Existing confirmed processing wins; only speculative extension can pause or boundedly catch up.
3. **Input dispatch:** once a safe tick exists, choose it once and use it for both local prediction and immediate send. Remote peers receive the command directly for speculation; the confirmation host also receives the original input immediately under the existing authority rules. A fresh hint can steer a future unsent input but cannot rewrite an already dispatched input's requested tick or sequence. Normal sends don't wait for the next seal.

Host-origin inputs are also immediate. Guests do not forward anyone else's input. The host stages an authenticated accepted command directly to its own Worker, not through a periodic local or remote input-relay queue. Same-tab canonical material is delivered at every seal; every other live recipient gets the compact manifest with ordered command IDs and one SHA-256 for nonempty batches.

## What is not a relay

* **Cold entry:** an exact checkpoint and canonical journal tail establish the starting prefix. No "warm-up" interval sends periodic Star provisional payloads after the start. Direct edges can come up independently; a guest missing bytes during startup uses targeted exact repair.
* **Late/missing data:** only that recipient requests the already-authoritative bytes. Healthy recipients and host seals continue. Missing or conflicting proof cannot silently become a neutral input, another seat, a new room or an already different seal.
* **Clock data:** small ping/pong phase metadata is not an input path and is never an ACK requirement. Clients need one valid sample before interactive mesh-clock readiness. A temporarily unsafe estimate can hold, briefly retry a never-sent one-shot edge at most once accepted, then discard on expiry with a visible sync state; it never sends the same accepted edge again.
* **Owner exit:** existing exact-room capture, fencing and resume remain the authority. Recoverability requires independently valid terminal proof; no durable room persistence was added.

## Limits and evidence boundaries

The earlier #118 A/B uses a same-page Chromium cohort with preplanned dispatch phase and authentic WebRTC edges. Early/late source slots and the independently scheduled frame phase can change speculative performance; that benchmark is not the live app's dynamic target policy. No displayed-frame latency, real-link RTT, 30-seat, mobile/background, or native GPU claim follows. Loopback fixture estimates do not prove one-way path asymmetry. The GameKit timing estimator treats midpoint timing as advisory and bounds staleness/jitter; do not infer a host's true per-leg delay from RTT alone.

Source checkout and distribution lock are separate: the experimental App CI verifies generated multiplayer.js bytes against the source build's manifest before loading those bytes solely inside a disposable native Play preview. The checked-in immutable vendor and public release version are unchanged; there is no normal end-user fallback from missing clock code to another authority.

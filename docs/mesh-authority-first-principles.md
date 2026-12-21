# Mesh preview: inputs are immediate, authority is singular

Public Play without options uses Mesh and its authenticated authority clock on the official GameKit release. `browserStar=star` or `prefer` requests Star; `browserStar=wss` requests the Worker socket. The explicit `mesh-preview` path keeps a separate diagnostic clock switch for controlled tests only.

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

CI exercises official GameKit `v0.69.10` directly. The vendored byte hashes and exact distribution/source revisions are in `gamekit.lock.json`; the Pages build verifies all consumed hashes before native tests. No source overlay or gameplay-version change is needed. There is no normal end-user fallback from missing clock code to another authority.

## 공통 모듈과 레이드의 책임

GameKit `transport`의 `openMeshRtcPeer`와 `MeshPeerFleet`가 호스트 연결과 게스트 사이의 직접 전송을 담당한다. 서버는 `game-server.createMeshIdentity`로 제어 소켓에 연결된 좌석과 세대를 검사한다. `multiplayer.createMeshHostCommandPort`와 `MeshCommandReceiver`가 확정 목록을 주고받고 누락된 명령을 복구한다. 레이드는 3바이트 입력 검증, 신호 이름, 좌석 연결 번호, 복구 요청 시한을 소유한다. 기존 프로토콜과 게임 버전은 유지한다.

## Adapter seam

`browser-raid-carrier-route.js` selects the carrier for the fresh dial or the ticket namespace. The shared browser admission and authority lease path does not parse Mesh control, retain its roster, or choose its authority clock. Those live in the registered carrier. The authoritative relay keeps one tick owner; provisional forwarding, the canonical seal encoder, and provisional material at entry are capabilities of the attached port. The worker sideband's existing IPC wire names are preserved.

Only a fresh, unadmitted client moves from Mesh to Star, then to WSS, after a qualified control-path failure. A valid same-epoch owner-ended control signal before link-ready, or a qualified RTC answer plus failed/timed-out ICE with signaling still open, can trigger that path. An auth, version, bare 1012, wrong epoch, abort or issued ticket cannot trigger cross-room fallback. An admitted user may instead resume the exact same authority boundary using its original ticket; absent that proof, fail closed. Missing guest-to-guest edges still use targeted canonical repair while the owner link is live.

`soulmori-raid-17` and v0.28.0 use isolated Worker directory/room scopes by protocol, version and carrier. Existing saves and checkpoints keep their formats; old room tickets are not migrated. Worker health and WebSocket smoke (default Mesh admission and explicit WSS hello/rejection/leave) must pass before publishing Pages. Native loopback and controlled impairment do not prove WAN, 30-seat Mesh coverage or real-device ICE success.

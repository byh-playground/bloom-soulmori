# Exact Soulmori Play replay

The source is the four-player Mesh Play tape from Soulmori #119 at `81ba4104d960d32cc1c3ede1f86123b3369006a3`, Actions run 50256485516, artifact 17207788991. The artifact is read by the isolated Actions job; nothing from the captured checkpoint is committed. Run `node scripts/qa-mesh-replay.mjs /path/to/mesh-clock-live-tape.json` after installing Playwright Chromium.

The tape freezes 96 seals (198 through 293), including 24 accepted commands and eight edge commands, source ID/sequence/order/bytes, and the actual recorded dispatch and seal offsets. Every arm restores the same warm Soulmori checkpoint via the real headless world and GameKit rollback. Every confirmed command list is checked at every tick. Locked terminal boundary 294 is validated against the capture's canonical sorted-JSON SHA-256: `9bd1435d0ab7f120145687e5340ddfacb48942bc1392d2783e6976094ec2fc26`.

Seat order (to identify host traffic) is independent of the GameKit wire slot order. After restoring a headless world for each seat, both transports share the same simulation and Replay schedule. Star sends ordinary region command frames with a 40 Hz forward pulse; Mesh uses the final production manifest/receiver/direct/repair code, without forwarding normal guest input payloads. Browser links use real reliable ordered RTC. Test guest→host ingress framing remains common to both arms; reported bytes are application-framed test relay traffic, excluding the ICE/DTLS/SCTP overhead, warm bootstrap, admission, live clock sync and reservation ACKs. First application is when the command actually first runs in the simulation, including a speculative or corrective replay; no renderer or player-visible presentation is measured.

This is not a matched test of the *target-selection algorithm*: both arms deliberately reuse the accepted Mesh tape, including its recorded phase. The separate live Play tests are appropriate for clock/admission behavior and use independently selected ticks, but are not matched comparisons. This replay also uses one clock/event loop rather than independent foreground clients, no network jitter beyond local scheduling, and only one four-player initial state and input tape. Repeats alternate arm order; they do not add independent players or scenes. The earlier dense synthetic tape/replay has its own branch and separate results.

## Result: six native matched A/B pairs

[Replay CI 50257340528](https://github.com/byh-playground/bloom-soulmori/actions/runs/50257340528) passed, exact replay commit `b170c09b30724934b17f481a12cd7d2d54aa9e4a`. Each case ran three alternating A/B pairs, 36 matched guest→guest command paths, 36 host-involved paths and 288 remote seals per pair. All runs reproduced the capture's terminal hash and exact canonical command sequences; none needed repair.

| Condition | Guest→guest provisional p50, Star → Mesh | Guest→guest first simulation application, paired p50 / p95 delta | Guest seal application p95, Star → Mesh |
| --- | --- | --- | --- |
| Native loopback | 15.4–15.6 → 0.3–0.4 ms | −0.6 to 0.0 / +4.1 to +4.4 ms | 5.7–6.2 → 5.8–6.3 ms |
| Added 14 ms per leg | 35.5–45.4 → 14.7 ms | −1.7 to −0.1 / +4.2 to +9.0 ms | 16.5–17.3 → 16.4–17.7 ms |

At 14 ms, the paired provisional median gain was 20.8–30.6 ms, but first simulation application did not show a commensurate gain. Host-involved first simulation paired p50 delta was −3.6 to +1.2 ms; paired p95 varied from +7.3 to +96.9 ms while each arm's own host-involved p95 was about 333–340 ms. Per-arm p95 and p95 of paired differences answer different questions. This is a sparse capture; static lead and its arrival relationship to prediction can absorb a direct-delivery improvement.

Per pair, replay-scope traffic was host 7,848 → 8,904 bytes (+13.5%) and room 8,226 → 10,038 bytes (+22.0%) at either leg delay. In this sparse run, the constant manifest cost matters. The earlier synthetic dense 8-player tape showed fewer host bytes but higher room bytes; do not combine those workloads or interpret either value as UDP/Cloudflare billing.

# Comparable active Soulmori encounter QA

`qa-topology-clock-comparable-combat.mjs` compares independent actual Play rooms with one GameKit clock algorithm in both arms. WebRTC and normal keyboard→worker→rollback paths are exercised. The ordinary browser Star picks up authenticated epoch/nextTick pong support only in the isolated test browser response; this is not shipped. Canonical equivalence is validated among the four players *within* each model; independent room canonical tick sequences are not claimed to match across arms.

With `MESH_LIVE_LOCK_COMBAT=1`, after the four-seat warm roster gate, the host physically walks the east doorway via ordinary inputs. Both arms must initialize the same confirmed depth-2 trap chamber for seed 271828: route `[1]`, room key 187, with a living warden. Active measurements stop at the last sampled living warden in the original chamber; a 90-second scripted input wall duration is not a 90-second active fight. Network B/s/PPS counters cover the wall input window, and the capture reports that explicitly. Observed host projected gameplay samples are an approximately 250ms activity boundary and do not represent exact onset or a matched per-tick experiment. The frozen canonical replay already covers exact per-tick comparisons separately.

With `MESH_LIVE_FIXED_FOREGROUND=1`, the already-joined Chrome targets must remain visible and focus-enabled. The test drives independent per-target CDP Input commands without recurring bringToFront calls; the host is placed foreground once. Counters require trusted keydowns with zero hidden events and at least one authoritative acceptance from every seat. The short Chromium smoke 50260122150 / 155016419355 passed with 4/4 trusted keydowns and 6/6 accepted inputs per seat (including 2/2 dash edges) on both models. This does not establish Windows-native window placement or GPU timing. Hidden input is not patched or bypassed.

With `MESH_LIVE_NATIVE_GPU=1 MESH_LIVE_RENDER=host MESH_LIVE_SUSTAIN=1`, the installed browser is launched headful and CDP must identify a hardware WebGL renderer before Play. Exactly one host scene paints, others simulate without paint. A post-paint call (or the real draw counter sampled in rAF if direct hook unavailable) after projecting the input's tick is a presentation proxy, not a pixel or monitor scan-out verification. If there are insufficient draws the measured network/simulation window is retained and the rendered metric is marked unmeasured. This suite is isolated from production, merges/releases and user saves.

## Verified cloud comparison, renderer disabled

[Run 50260122150, active encounter job](https://github.com/byh-playground/bloom-soulmori/actions/runs/50260122150/job/155016418838): both models reached the same confirmed depth-2 trap path `[1]`, room key 187, 1 live Warden. The comparable contiguous active slice was 18.94 s for Star and 23.37 s for Mesh; each scripted wall run took about 95 seconds, and both later reached route `[1,2,2]`. The 95 seconds must not be reported as 95 seconds of equivalent fighting. No 3D drawing was measured in the job.

| Active metric | Adapted Star | Adapted Mesh |
| --- | ---: | ---: |
| Host-accepted inputs | 101 / 101 | 125 / 125 |
| Guest→guest first executed simulation p50 / p95 | 218.3 / 317.5 ms (148 paths) | 68.9 / 306.9 ms (184 paths) |
| Guest→owner reservation p50 | 15.35 ms | 15.40 ms |
| Owner seal cadence p95 | 53.45 ms | 51.09 ms |
| Sampled confirmed backlog all-seat p95 / max | 0 / 0 | 0 / 0 |

The model may advance different ticks and interact with the Warden differently; these are independent live observations, not matched command-id deltas. The separate fixed canonical tape confirms exact same-state outcomes. Normal keyboard is isometric, not aligned to the dungeon square: world X is input X+Y and Z is input Y−X. The later waypoint fix uses d+s to move east, d+w to align north, and a+s to align south; an actual confirmed entrance check still rejects a different route.

## Hardware confirmation (one A/B pair)

The authorized native Windows run at source `d09935906ec83ce44f48bc70e7e73c529243a62c` used a GTX 1660 Ti, Chrome 159/ANGLE D3D11, four visible independent browsers with target-specific trusted keys, and one rendered foreground host. It retained native prewarming, corrected keyboard world axes, and both models entered and confirmed the same room `[1]`/187. Its active measured windows were 17.26 s Star and 21.11 s Mesh (about 96 s wall each). Each arm's four final canonical state hashes agreed internally.

| Hardware metric | Adapted Star | Adapted Mesh |
| --- | ---: | ---: |
| Scene draw interval p95 | 17.69 ms | 17.77 ms |
| Scene draw interval p99 | 18.39 ms | 18.35 ms |
| Frame intervals >33 ms | 0 | 1 |
| Confirmed queue p95 / max | 0 / 0 | 0 / 0 |
| Guest→guest first executed simulation p50 / p95 | 49.46 / 294.98 ms | 39.18 / 279.59 ms |
| Guest input → host drawn projection p50 / p95 | 52.29 / 293.64 ms | 43.98 / 301.46 ms |

This is one actual Windows hardware A/B pair, not measured monitor scan-out and not two 96-second combat intervals. The isolated CI run 50260790371's long no-render arm detected 2 terminal checkpoint hashes; the short trusted-input check passed. Exact debugging remains separate, and no new public rollout is implied by these readings.

### Checkpoint mismatch follow-up

Two isolated exact-route long reruns, [155020583672](https://github.com/byh-playground/bloom-soulmori/actions/runs/50261369717/job/155020583672) and [155020633661](https://github.com/byh-playground/bloom-soulmori/actions/runs/50261384810/job/155020633661), passed four-peer terminal checkpoint equality in both arms. Their active trap windows (Star/Mesh) were 22.71/20.65 s and 23.66/16.28 s; the second run additionally traced canonical command digests. The earlier two-hash failure is therefore intermittent and not localized, not proven harmless or fixed. Enabling `MESH_LIVE_DIVERGENCE_TRACE=1` captures a mismatch's gate, tick, seat-group hashes, first differing field paths and last 12 accepted canonical command hashes while still failing the gate. Neither topology is assigned the cause without a repeat carrying this evidence.

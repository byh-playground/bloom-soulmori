# Class-first migration ledger

Scope: first-party JavaScript under `src/` (excluding pinned `src/vendor/`) and `server/`. The generated service worker, dependency artifacts and release tooling are not game-state owners; their browser/platform callbacks remain valid. Tests and tools are migrated wherever they consume renamed APIs, including dynamic imports inside browser fixtures.

[class-first-inventory.csv](class-first-inventory.csv) records named top-level functions in this pass. The **candidate** column is syntax, not a verdict. A Promise constructor is not a domain factory; a function returning a Vector3 can still implement a domain rule. `review` is unresolved, not compliant. Object-literal methods, nested closures, callbacks and cross-file writes cannot be exhaustively judged by a top-level scan, so this ledger is a starting point, not a certification.

| Completed slice | Ownership | Evidence |
|---|---|---|
| Route and replay | Encounter owns DungeonRoute; RaidJournal owns ReplayInputStream and anonymous seat mapping. | Dungeon seed/trace and rollback playback + exact membership slots and six input bytes. |
| Progression | ProgressionProfile owns a GameKit transaction draft; EquipmentRoll owns its seeded RNG. Pure projections and validation belong to DungeonTier, RaidLoadout, EquipmentFusion, ArcherLooks and ProfileSchema. | Previous release vs candidate: 128 seeds × four settlements = 512 byte-identical JSON profiles including tier, loadout and eligible fusion. Legacy v1 saves and raid receipts tested. |
| Motion and loot confirmation | PixelMotion, BossMotion, BossRigProbeReader, DashRollPose and DashRollTrail own their history, probes or scratch; RaidNetworkSimulation receives RaidLootConfirmation and runtime ports by composition. | Dash curve, pose restoration, boss phases, headless vs presented transforms, rollback/rewind and replay tests; exact interpolation and discontinuity test. |

Next semantic passes: reservation and network owners; simulation actors and combat state; rendering/atlas resource owners; menu/UI and debug sessions. Do not turn externally mutated state into a static helper; check genuine inheritance/ability/composition against DEV-003. For motion hot paths retain reused vectors, typed arrays, DTO shapes, and browser hook contracts. For each pass check the current World operation selection, replay parity, CI and deployed entry path.

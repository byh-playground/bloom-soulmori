import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
if (!process.argv[2]) throw new Error('Pass an independent baseline repository checkout');
const baselineWorld = await import(
    pathToFileURL(resolve(process.argv[2], 'src/raid/raid-headless-world.js')).href
);
const before =
    baselineWorld.createRaidHeadlessWorld ??
    ((...args) => new baselineWorld.RaidHeadlessWorld(...args));
const after = (...args) => new RaidHeadlessWorld(...args);
import { RaidHeadlessWorld } from '../src/raid/raid-headless-world.js';
import { RaidLoadout, ProgressionProfile } from '../src/progression/model.js';
const loadout = ProgressionProfile.getLoadout(ProgressionProfile.defaultProfile(1));
let frames = 0,
    rewinds = 0;
for (let tier = 1; tier <= 6; tier++)
    for (const seed of [1132, 49220]) {
        const init = {
            mode: 'online',
            matchId: 'parity',
            launchSeed: seed + 4,
            seed,
            dungeonTier: tier,
            launchProfile: RaidLoadout.computeProfile(loadout),
        };
        const fx = [[], []],
            worlds = [before, after].map((f, i) => f(init, { onFx: (e) => fx[i].push(e) }));
        for (const w of worlds) {
            w.bindConnection({ connection: { confirmedBacklog: 0 } });
            w.welcome('one');
            w.prime({ seed, tick: 0 });
        }
        for (let tick = 0; tick < 330; tick++) {
            const membership =
                tick === 0 || tick === 12
                    ? [
                          {
                              type: 'join',
                              playerId: tick ? 'two' : 'one',
                              meta: { loadout, look: 'feather' },
                          },
                      ]
                    : tick === 180
                      ? [{ type: 'leave', playerId: 'two' }]
                      : [];
            const cmd = [
                {
                    playerId: 'one',
                    payload: Uint8Array.of(
                        tick % 80 < 40 ? 255 : 70,
                        tick % 60 < 30 ? 128 : 254,
                        tick % 24 === 0 ? 1 : 0,
                    ),
                },
            ];
            const args = { tick, membership, resimulating: tick === 120 };
            for (const w of worlds) {
                if (tick === 120) {
                    const cp = w.checkpoint();
                    w.tick([], args);
                    w.restore(cp);
                    rewinds++;
                }
                w.tick(cmd, args);
            }
            assert.equal(
                JSON.stringify(worlds[1].checkpoint()),
                JSON.stringify(worlds[0].checkpoint()),
                'tier ' + tier + ' seed ' + seed + ' tick ' + tick,
            );
            frames++;
        }
        assert.deepEqual(fx[1], fx[0]);
    }
console.log(
    JSON.stringify({
        frames,
        rewindsPerBuild: rewinds / 2,
        tiers: 6,
        seedsPerTier: 2,
        notes: 'exact JSON and emitted effect sequence',
    }),
);

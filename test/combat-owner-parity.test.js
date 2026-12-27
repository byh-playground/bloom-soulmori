import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { RaidHeadlessWorld } from '../src/raid/raid-headless-world.js';
import { RaidLoadout, SLOT } from '../src/progression/model.js';
import { ROOM_EDGE, SIDES } from '../src/dungeon/simulation/route.js';
import { DT } from '../src/raid/simulation/rules.js';

// Exact per-tick checkpoint and emitted effect baseline from bd566b4.
const expected = [
    'ec3b2420a3f98dad46391fddcc6e52661f7adb4e77d94fc1a9faf88ed1ce303b',
    '4424a6d859cc38255a0dd79697462d7f36685573cc2aa9ffacadc7c478ba02f8',
    '7079c978204c82489e06a0d379d686254f0f799f6528dcce02fe16f0cd8ebd2b',
    '32a912eb5acf5a883791816e2df3ca709bf65b7527454b2d49f0bc1e772036c8',
];
let index = 0;
for (const [tier, seed, look, scenario] of [
    [1, 91, 'feather', 'death'],
    [2, 97, 'leaf', 'death'],
    [3, 123, 'rabbit', 'boss'],
    [6, 221, 'feather', 'boss'],
]) {
    const expectedHash = expected[index++];
    test('combat state and effect sequence preserved ' + tier + ' ' + scenario, () => {
        const loadout = Object.fromEntries(Object.keys(SLOT).map((key) => [key, null]));
        const events = [];
        const world = new RaidHeadlessWorld(
            {
                launchSeed: seed,
                dungeonTier: tier,
                launchProfile: RaidLoadout.validateRaidLoadout(loadout, look),
            },
            { onFx: (kind, data) => events.push({ kind, data }) },
        );
        world.bindConnection({ connection: { confirmedBacklog: 0 } });
        const playerId = 'class-proof';
        world.welcome(playerId);
        world.prime({ seed, tick: 0 });
        const membership = [{ type: 'join', playerId, meta: { loadout, look } }];
        world.tick([], { tick: 0, membership, resimulating: false });
        const body = world.readLocal(),
            room = world.dungeon.dungeon;
        let first = 1;
        if (scenario === 'death') {
            const mob = room.nearest(body.root.position);
            body.root.position.copy(mob.root.position).add({ x: 1.8, y: 0, z: 0 }).setY(0);
            body.attackIntervalMs = 3200;
            body.hp = 42;
        } else {
            for (; room.active && first <= 5; first++) {
                for (let i = 0; room.remaining && i < 200; i++) {
                    for (let m; (m = room.nearest(body.root.position));) room.damage(m, 100000);
                    room.advance(
                        DT,
                        [],
                        () => {},
                        () => {},
                    );
                }
                const [x, z] = SIDES[(room.entry + 1) % SIDES.length];
                body.root.position.set((ROOM_EDGE - 0.4) * x, 0, (ROOM_EDGE - 0.4) * z);
                world.tick([], { tick: first, membership: [], resimulating: false });
            }
            if (room.active) throw Error('failed to reach boss');
            body.root.position.copy(world.encounter.boss.root.position).add({ x: 0, y: 0, z: 5 });
        }
        const hash = createHash('sha256');
        let checked = 0;
        for (let tick = first; tick < 330; tick++) {
            const commands =
                tick % 39 === 12
                    ? [{ playerId, payload: Uint8Array.of(128, 128, 1) }]
                    : tick % 20 === 0
                      ? [{ playerId, payload: Uint8Array.of(255, 128, 0) }]
                      : tick % 20 === 5
                        ? [{ playerId, payload: Uint8Array.of(128, 128, 0) }]
                        : [];
            const context = { tick, membership: [], resimulating: false };
            if (tick === 99) {
                const before = world.checkpoint();
                world.tick([{ playerId, payload: Uint8Array.of(0, 128, 0) }], context);
                world.restore(before);
                context.resimulating = true;
            }
            world.tick(commands, context);
            hash.update(JSON.stringify([world.checkpoint(), events.splice(0)]));
            checked++;
        }
        assert.equal(checked, scenario === 'death' ? 329 : 324);
        assert.equal(hash.digest('hex'), expectedHash);
    });
}

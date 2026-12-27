import assert from 'node:assert/strict';
import test from 'node:test';
import { MultiplayerController } from '../src/vendor/gamekit/multiplayer.js';
import { RAID_NETWORK_SETTINGS } from '../src/raid/network-settings.js';
import { RaidParticipant, RaidCommandBatch } from '../src/raid/simulation/participant.js';
import { RaidLoadout, ProgressionProfile } from '../src/progression/model.js';
import { DUNGEON, time, RaidCombatRules } from '../src/raid/simulation/rules.js';

test('two confirmed raid replicas preserve each participant input, equipment and lives', () => {
    const online = new MultiplayerController(RAID_NETWORK_SETTINGS);
    assert.equal(online.settings.tickRate, 20);
    assert.equal(online.settings.profile, 'interpolated');
    const group = {
        id: 'raid',
        epoch: 0,
        hostId: 'relay',
        hostKind: 'server',
        players: ['alice', 'bob'],
    };
    const base = RaidLoadout.computeProfile(
        ProgressionProfile.getLoadout(ProgressionProfile.defaultProfile(1)),
    );
    const profiles = [base, { ...base, power: 55, hp: 200, dashDistance: 10 }];
    const host = online.createHost({ group });
    const replicas = group.players.map(() => {
        const players = new Map(
            group.players.map((id, i) => [
                id,
                { id, participant: new RaidParticipant(profiles[i]) },
            ]),
        );
        const dashes = [];
        const replica = online.createReplica({
            group,
            step({ commands }) {
                new RaidCommandBatch(players, (body) => {
                    dashes.push([body.id, body.participant.moveX, body.participant.moveY]);
                }).apply(commands);
            },
        });
        return { players, dashes, replica };
    });
    assert.equal(host.submit('alice', 0, Uint8Array.of(255, 128, 0)), 0);
    assert.equal(host.submit('bob', 0, Uint8Array.of(128, 1, 0)), 0);
    assert.equal(host.submit('alice', 1, Uint8Array.of(128, 128, 1)), 0);
    assert.equal(host.submit('alice', 2, Uint8Array.of(128, 128, 0)), 0);
    const packet = host.seal(1);
    for (const { players, dashes, replica } of replicas) {
        assert.equal(replica.receive(group.hostId, packet), true);
        assert.equal(replica.advance(1), 1);
        const alice = players.get('alice').participant;
        const bob = players.get('bob').participant;
        assert.deepEqual(dashes, [['alice', 1, 0]]);
        assert.equal(alice.moveX, 0);
        assert.equal(bob.moveY, -1);
        assert.equal(alice.profile.power, base.power);
        assert.equal(bob.profile.power, 55);
        assert.equal(bob.profile.hp, 200);
        assert.notEqual(
            RaidCombatRules.createDashRules(alice.profile).speed,
            RaidCombatRules.createDashRules(bob.profile).speed,
        );

        const initialRevives = alice.revivesRemaining;
        for (let i = 0; i < initialRevives; i++) {
            assert.equal(alice.loseLife(), true);
            assert.equal(alice.phase, 'reviving');
            assert.equal(alice.revive(), true);
        }
        assert.equal(alice.loseLife(), false);
        assert.equal(alice.phase, 'eliminated');
        assert.equal(alice.revive(), false);
        assert.equal(bob.revivesRemaining, initialRevives);
        assert.equal(RaidCommandBatch.exhausted(players), false);

        assert.equal(bob.loseLife(), true);
        assert.equal(RaidCommandBatch.exhausted(players), false);
        assert.equal(bob.revive(), true);
    }
});

test('main soul needs two seconds, loses five percentage points per second and survives rollback', () => {
    const body = new RaidParticipant({});
    while (body.loseLife()) assert.ok(body.revive());
    assert.equal(body.rescueProgress, 0);
    const second = time.ceilTicks(1000);
    for (let i = 0; i < second; i++) assert.equal(body.advanceRescue(true), false);
    assert.equal(body.rescueProgress, 0.5);
    for (let i = 0; i < second; i++) body.advanceRescue(false);
    assert.equal(body.rescueProgress, 0.45);
    const restored = RaidParticipant.restore(body.snapshot());
    const remaining = time.ceilTicks(DUNGEON.rescueMs * 0.55);
    for (const p of [body, restored]) {
        for (let i = 0; i < remaining - 1; i++) assert.equal(p.advanceRescue(true), false);
        assert.equal(p.revive(), false);
        assert.equal(p.advanceRescue(true), true);
        assert.equal(p.revive(), true);
        assert.equal(p.revivesRemaining, 5);
        assert.equal(p.rescueProgress, 0);
        for (let lives = 4; lives >= 0; lives--) {
            assert.equal(p.loseLife(), true);
            assert.equal(p.revive(), true);
            assert.equal(p.revivesRemaining, lives);
        }
        assert.equal(p.loseLife(), false);
        assert.equal(p.phase, 'eliminated');
        assert.equal(p.advanceRescue(false), false);
        assert.equal(p.rescueProgress, 0);
        assert.deepEqual(RaidParticipant.restore(p.snapshot()).snapshot(), p.snapshot());
    }
    assert.deepEqual(body.snapshot(), restored.snapshot());
    for (const rescueTicks of [-1, time.ceilTicks(DUNGEON.rescueDecayMs) + 1, 3.5, null])
        assert.throws(() => RaidParticipant.restore({ ...body.snapshot(), rescueTicks }));
});

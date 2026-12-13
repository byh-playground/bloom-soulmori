import assert from 'node:assert/strict';
import test from 'node:test';
import { MultiplayerController } from '../src/vendor/gamekit/multiplayer.js';
import { RAID_NETWORK_SETTINGS } from '../src/raid/network-settings.js';

test('received movement, release and dash predict on the next update; a late dash rolls back', () => {
    let now = 0;
    const controller = new MultiplayerController({ ...RAID_NETWORK_SETTINGS, now: () => now });
    const group = {
        id: 'raid',
        epoch: 0,
        hostId: 'relay',
        hostKind: 'server',
        players: ['a', 'b'],
    };
    const host = controller.createHost({ group });
    const encoder = new TextEncoder();
    const decoder = new TextDecoder();
    const assemble = (localPlayerId) => {
        let world = { x: 0, held: 0, hp: 100, dashes: 0 };
        const replica = controller.createRollbackReplica({
            group,
            localPlayerId,
            adapter: {
                save: () => encoder.encode(JSON.stringify(world)),
                load: (bytes) => {
                    world = JSON.parse(decoder.decode(bytes));
                },
                step({ commands }) {
                    let dodged = false;
                    for (const c of commands) {
                        if (c.playerId === 'a' && c.payload[2] === 1) {
                            world.x += 10;
                            world.dashes++;
                            dodged = true;
                        } else if (c.playerId === 'a') {
                            world.held = c.payload[0] - 128;
                        }
                    }
                    if (commands.some((c) => c.playerId === 'b') && !dodged) world.hp -= 30;
                    world.x += world.held;
                },
            },
        });
        return { replica, state: () => ({ ...world }) };
    };
    const a = assemble('a');
    const b = assemble('b');
    function frame() {
        now += 1000 / RAID_NETWORK_SETTINGS.tickRate;
        for (const { replica } of [a, b]) controller.advanceFrame({ now, replica });
    }
    function receiveNextSeal() {
        const framePacket = host.seal(host.nextTick + 1);
        for (const { replica } of [a, b]) replica.replica.receive(group.hostId, framePacket);
    }
    function sealUntil(tick) {
        while (host.nextTick <= tick) {
            receiveNextSeal();
            frame();
        }
    }
    let sequence = 0;
    function send(payload, deliver = true) {
        let requested;
        assert(
            a.replica.submitLocal(++sequence, payload, (id, bytes, tick) => {
                requested = tick;
                assert.equal(tick, a.replica.tick);
                if (deliver) assert.equal(host.reserve('a', id, bytes, tick), 'accepted');
                return true;
            }),
        );
        return requested;
    }
    while (!a.replica.primed || !b.replica.primed) frame();

    send(Uint8Array.of(129, 128, 0));
    frame();
    assert.equal(a.state().held, 1);
    assert.equal(b.state().held, 0);
    const releaseTick = send(Uint8Array.of(128, 128, 0));
    // A previous empty tick arrives while the release itself remains unconfirmed.
    receiveNextSeal();
    assert(host.nextTick < releaseTick);
    frame();
    assert.equal(a.state().held, 0);

    sealUntil(3); // A live relay continues publishing while the player is entering inputs.
    const dash = Uint8Array.of(128, 128, 1);
    const execute = send(dash, false);
    assert.equal(host.reserve('b', 1, Uint8Array.of(128, 128, 0), execute), 'accepted');
    receiveNextSeal();
    assert(host.nextTick < execute);
    frame();
    assert.equal(a.state().dashes, 1);
    assert.equal(a.state().hp, 100);
    sealUntil(execute);
    assert.equal(host.reserve('a', sequence, dash, execute), 'late');
    assert.equal(a.state().dashes, 0);
    assert.equal(a.state().hp, 70);
    assert.equal(a.state().x, 1);
    assert.equal(a.replica.confirmedBoundary, b.replica.confirmedBoundary);
    assert.deepEqual(a.replica.saveConfirmed().bytes, b.replica.saveConfirmed().bytes);

    const predictionLimit =
        a.replica.confirmedBoundary + RAID_NETWORK_SETTINGS.rollback.windowTicks;
    for (let tick = a.replica.tick; tick < predictionLimit; tick++) frame();
    assert.equal(a.replica.tick, predictionLimit);
    assert.equal(send(Uint8Array.of(129, 128, 0)), predictionLimit);
    frame();
    assert.equal(a.replica.tick, predictionLimit);
    assert.equal(a.state().held, 0);

    // The next seal opens the first available live tick, without moving the request.
    const packet = host.seal(host.nextTick + 1);
    a.replica.replica.receive(group.hostId, packet);
    frame();
    assert(a.replica.tick > predictionLimit);
    assert.equal(a.state().held, 1);
});

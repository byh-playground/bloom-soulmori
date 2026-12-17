import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createRaidRelay } from '../server/relay-core.js';
import { createFieldLoot, lootKey } from '../src/dungeon/loot.js';
import { beginRun, collectFieldLoot, settleRun } from '../src/progression/model.js';
import { createProgressSave } from '../src/progression/storage.js';
import { createRaidLootConfirmation } from '../src/raid/raid-loot-confirmation.js';
import { RAID_COMPATIBILITY, RAID_NETWORK_SETTINGS } from '../src/raid/network-settings.js';
import { createConfirmedRaidSettlement } from '../src/raid/settlement.js';
import { createRegionFailoverRoom } from '../src/vendor/gamekit/game-server.js';
import {
    createRecoverableRegionInputReplica,
    createRegionHostAuthority,
    REGION_SYNC_VERSION,
} from '../src/vendor/gamekit/multiplayer.js';
import { memoryAdapter } from '../src/vendor/gamekit/save.js';

async function until(find, name) {
    for (let i = 0; i < 100; i++) {
        const result = find();
        if (result !== undefined) return result;
        await delay(2);
    }
    throw Error('Missing ' + name);
}

// The room, authority, rollback record, loot, and save APIs below are production code.
// An in-process socket and transactional store make the lease/cursors deterministic.
// The loot scene is deliberately small: it uses real boss-drop and pickup rules,
// but does not play the whole dungeon or model browser rendering/net latency.
class FixtureSocket {
    readyState = 1;
    #sent = [];
    #listeners = new Map();
    #requests = 0;

    addEventListener(type, receive) {
        this.#listeners.set(type, receive);
    }

    send(data) {
        this.#sent.push(JSON.parse(data));
    }

    close(code, reason) {
        if (this.readyState !== 1) return;
        this.readyState = 3;
        this.#listeners.get('close')?.({ code, reason });
    }

    receive(message) {
        this.#listeners.get('message')?.({ data: JSON.stringify(message) });
    }

    latest(type, match = () => true) {
        return this.#sent.findLast((message) => message.type === type && match(message));
    }

    next(type, match) {
        return until(() => this.latest(type, match), type);
    }

    async rpc(type, params) {
        const id = ++this.#requests;
        this.receive({ type, id, ...params });
        return (await this.next('raid-host-reply', (message) => message.id === id)).result;
    }
}

function fixtureAuthority(clock) {
    let data = new Map();
    let pending = Promise.resolve();
    return createRegionHostAuthority({
        clock,
        leaseMs: 100,
        reserveGraceMs: 20,
        fallbackHostId: 'relay',
        transaction(operation) {
            const result = pending.then(async () => {
                const staging = new Map(data);
                const value = await operation({
                    get: (key) => structuredClone(staging.get(key)),
                    put: (key, next) => staging.set(key, structuredClone(next)),
                    delete: (key) => staging.delete(key),
                });
                data = staging;
                return value;
            });
            pending = result.catch(() => {});
            return result;
        },
    });
}

function createFixture() {
    let now = 1_000;
    let id = 0;
    const relay = createRaidRelay({
        now: () => now,
        uuid: () => 'fixture-' + ++id,
        recovery: {
            createAuthority: () => fixtureAuthority(() => now),
            createFailoverRoom: createRegionFailoverRoom,
            inputOptions: RAID_NETWORK_SETTINGS.inputLimits,
            readRoutes: () => [],
            isWarm: () => false,
        },
    });

    function join(ticket) {
        const seat = new FixtureSocket();
        relay.connect(seat, {
            ticket: ticket ?? relay.reserve().ticket,
            resume: Boolean(ticket),
            channel: 'reward-fixture',
        });
        seat.receive({ type: 'hello', meta: { look: 'feather' }, ...RAID_COMPATIBILITY });
        return seat;
    }

    async function heldSeat(donor, checkpoint, ticket) {
        const previous = donor.latest('checkpoint-request')?.id;
        const seat = join(ticket);
        const { id } = await donor.next('checkpoint-request', (message) => message.id !== previous);
        donor.receive({
            type: 'checkpoint',
            id,
            tick: checkpoint.tick,
            snapshot: JSON.stringify(checkpoint),
        });
        await seat.next('start');
        return seat;
    }

    return {
        join,
        heldSeat,
        close: relay.close,
        async pulseUntil(seat, tick) {
            for (let i = 0; i < 16; i++) {
                const latest = seat.latest('raid-host-committed');
                if (latest?.record.packet.toTick >= tick) return latest.record;
                now += 25;
                relay.pulse(2);
                await delay(2);
            }
            throw Error('Fallback did not seal tick ' + tick);
        },
        async cutHost(host, listener) {
            host.close(1001, 'fixture host disconnected');
            now += 200;
            relay.pulse(2);
            const { state } = await listener.next(
                'raid-host-authority',
                (message) => message.state.group.epoch > 0,
            );
            assert.equal(state.group.hostKind, 'server');
            return state;
        },
    };
}

function createFixtureLoot(seed, checkpoint, playerId, save) {
    const fieldLoot = createFieldLoot(seed, 1);
    const player = {
        id: 19,
        hp: 100,
        root: { position: { x: 3, z: 0 } },
    };
    if (checkpoint.loot) fieldLoot.restore(checkpoint.loot);
    else fieldLoot.boss(6, { x: 0, z: 0 }, 0);
    const history = createRaidLootConfirmation({ fieldLoot, readPlayerId: () => player.id, save });

    return {
        fieldLoot,
        history,
        step({ tick, commands }) {
            // The fixture only places the existing player near the authored drop
            // after a real reserved movement input appears in the authority journal.
            // Pickup distance, eligibility, receipt identity and item rolls are real.
            if (
                commands.some(
                    (command) => command.playerId === playerId && command.payload[0] === 0,
                )
            )
                player.root.position.x = 0;
            fieldLoot.collect([player], tick);
            history.stageLoot(tick);
        },
    };
}

async function makeJournalReplica(seat, start, world) {
    const replica = createRecoverableRegionInputReplica({
        roomId: start.group.id,
        tick: start.tick,
        step: world.step,
        async readBatch(tick) {
            const result = await seat.rpc('raid-host-catch-up', { tick });
            if (result.status === 'caught-up') return null;
            assert.equal(result.status, 'batch');
            for (const command of result.packet.commands)
                command.payload = Uint8Array.from(command.payload);
            return result;
        },
    });
    return {
        replica,
        async advance(tick, publish) {
            while (replica.tick < tick) assert.ok(await replica.readNext());
            world.history.publishLoot(publish ?? replica.tick);
        },
    };
}

async function beginSave(memory, receiptLog) {
    const save = createProgressSave(() => 12345, memory);
    let latest = Promise.resolve();
    await save.load();
    if (!save.data.run) await save.update((profile) => beginRun(profile, 1, 'online'));
    const id = save.data.run.id;
    return {
        id,
        save,
        persisted: () => latest,
        collect(details) {
            receiptLog.push(details);
            latest = save.update((profile) => collectFieldLoot(profile, id, details));
        },
    };
}

test('a pickup confirmed after host loss persists once when the same raid seat reloads and replays it', async () => {
    const room = createFixture();
    const disk = memoryAdapter();
    const receipts = [];
    try {
        const primary = room.join();
        const first = await primary.next('start');
        const collector = await room.heldSeat(primary, { tick: 0 });
        const collectorStart = collector.latest('start');
        const { playerId, ticket } = collector.latest('welcome');
        const donor = await room.heldSeat(primary, { tick: 0 });
        const opened = await beginSave(disk, receipts);
        const loot = createFixtureLoot(first.seed, {}, playerId, opened.collect);
        const live = await makeJournalReplica(collector, collectorStart, loot);
        const seal = await primary.rpc('raid-host-commit', {
            packet: {
                version: REGION_SYNC_VERSION,
                groupId: first.group.id,
                epoch: 0,
                fromTick: 0,
                toTick: 8,
                commands: [],
            },
        });
        assert.equal(seal.status, 'committed');
        await live.advance(8);
        const prePickup = { tick: 8, loot: loot.fieldLoot.snapshot() };
        assert.equal(opened.save.data.items.length, 0);

        const fallback = await room.cutHost(primary, collector);
        const pickupTick = fallback.nextTick + 1;
        const reserved = await collector.rpc('raid-host-fallback-input', {
            packet: {
                groupId: first.group.id,
                version: REGION_SYNC_VERSION,
                epoch: fallback.group.epoch,
                sequence: collectorStart.sequenceBase + 1,
                executeTick: pickupTick,
                payload: [0, 128, 0],
            },
        });
        assert.equal(reserved.accepted, 'accepted');
        await room.pulseUntil(collector, pickupTick + 1);
        await live.advance(pickupTick + 1, pickupTick);
        assert.equal(loot.fieldLoot.forPlayer(19).receipts.length, 1, 'real world pickup exists');
        assert.equal(opened.save.data.items.length, 0, 'exclusive tick has not crossed pickup');
        loot.history.publishLoot(pickupTick + 1);
        await opened.persisted();
        assert.equal(receipts[0].receipts[0].key, lootKey(6, 31));
        assert.equal(opened.save.data.items.length, 1);

        collector.close(1001, 'fixture page reloaded');
        const resumed = await room.heldSeat(donor, prePickup, ticket);
        const resume = resumed.latest('start');
        assert.equal(resumed.latest('welcome').playerId, playerId);
        assert.equal(resume.group.id, first.group.id);
        assert.equal(resume.group.epoch, fallback.group.epoch);
        const restored = await beginSave(disk, receipts);
        assert.equal(restored.id, opened.id);
        const replayLoot = createFixtureLoot(
            first.seed,
            JSON.parse(resume.snapshot),
            playerId,
            restored.collect,
        );
        const replay = await makeJournalReplica(resumed, resume, replayLoot);
        await replay.advance(pickupTick + 1);
        await restored.persisted();
        assert.deepEqual(
            receipts,
            [receipts[0], receipts[0]],
            'both sessions replay the same receipt',
        );
        assert.deepEqual(restored.save.data.items, opened.save.data.items);
        assert.equal(
            restored.save.revision,
            opened.save.revision,
            'duplicate receipt did not persist',
        );

        let writes;
        const end = createConfirmedRaidSettlement(({ outcome, loot: details }) => {
            writes = restored.save.update((profile) =>
                settleRun(profile, restored.id, outcome, details),
            );
        });
        const facts = { outcome: 'cleared', loot: receipts[0] };
        assert.equal(end.acceptConfirmed(facts), true);
        assert.equal(end.acceptConfirmed(facts), false);
        await writes;
        assert.equal(restored.save.data.items.length, 1);
        assert.equal(restored.save.data.clears[0], 1);
    } finally {
        room.close();
    }
});

test('a submitted join snapshot stays valid when its donor disconnects during commit', async () => {
    const room = createFixture();
    try {
        const host = room.join();
        const first = await host.next('start');
        const survivor = await room.heldSeat(host, { tick: 0 });
        const lastRequest = host.latest('checkpoint-request').id;
        const seal = await host.rpc('raid-host-commit', {
            packet: {
                version: REGION_SYNC_VERSION,
                groupId: first.group.id,
                epoch: 0,
                fromTick: 0,
                toTick: 8,
                commands: [],
            },
        });
        assert.equal(seal.status, 'committed');
        const newcomer = room.join();
        const { id } = await host.next(
            'checkpoint-request',
            (message) => message.id !== lastRequest,
        );
        host.receive({
            type: 'checkpoint',
            id,
            tick: 8,
            snapshot: JSON.stringify({ tick: 8 }),
        });
        host.close(1001, 'fixture host disconnected with admission in flight');
        assert.equal(survivor.latest('checkpoint-request'), undefined);
        const start = await newcomer.next('start');
        assert.equal(start.group.id, first.group.id);
        assert.equal(start.tick, 8);
        assert.equal(
            start.admissions.filter(
                ({ playerId }) => playerId === newcomer.latest('welcome').playerId,
            ).length,
            1,
        );
    } finally {
        room.close();
    }
});

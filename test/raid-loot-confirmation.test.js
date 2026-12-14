import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRaidLootConfirmation } from '../src/raid/raid-loot-confirmation.js';

function fixture() {
    let playerId = -1;
    const saves = [];
    const reads = [];
    const fieldLoot = {
        revision: 0,
        forPlayer(id) {
            reads.push(id);
            return { receipts: [{ key: id + ':' + this.revision }], firstRoom: true };
        },
    };
    const history = createRaidLootConfirmation({
        fieldLoot,
        readPlayerId: () => playerId,
        save: (loot) => saves.push(loot),
    });
    return {
        history,
        saves,
        reads,
        setPlayer(id) {
            playerId = id;
        },
        revise(rev) {
            fieldLoot.revision = rev;
        },
    };
}

test('loot remains predicted until the exclusive confirmed boundary and saves once', () => {
    const f = fixture();
    f.history.stageLoot(4);
    assert.deepEqual(f.reads, []);
    f.setPlayer(19);
    f.history.stageLoot(4);
    f.history.stageLoot(5);
    assert.deepEqual(f.reads, [19]);
    f.history.publishLoot(4);
    assert.deepEqual(f.saves, []);
    f.history.publishLoot(5);
    f.history.publishLoot(6);
    assert.deepEqual(f.saves, [{ receipts: [{ key: '19:0' }], firstRoom: true }]);
    assert.deepEqual(f.history.readConfirmedLoot(), f.saves[0]);
});

test('rewind drops only predicted future loot; game resets do not discard already confirmed receipts', () => {
    const f = fixture();
    f.setPlayer(19);
    f.history.stageLoot(4);
    f.revise(1);
    f.history.stageLoot(5);
    f.history.rewindLootHistory(5);
    f.history.publishLoot(7);
    assert.deepEqual(
        f.saves.map((x) => x.receipts[0].key),
        ['19:0'],
    );
    f.revise(1);
    f.setPlayer(23);
    f.history.stageLoot(8);
    f.history.resetLootHistory();
    f.history.publishLoot(9);
    assert.deepEqual(f.history.readConfirmedLoot(), f.saves[0]);
    f.history.stageLoot(9);
    f.history.publishLoot(10);
    assert.deepEqual(
        f.saves.map((x) => x.receipts[0].key),
        ['19:0', '23:1'],
    );
});

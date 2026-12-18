import assert from 'node:assert/strict';
import test from 'node:test';
import { BrowserRaidOwner } from '../src/raid/relay/browser-raid-owner.js';

const offer = { type: 'raid-star-offer', epoch: 1, groupId: 'raid', token: 'x' };

test('browser must get the ownership grant before issuing a raid start', (t) => {
    const sent = [];
    let packet;
    const owner = new BrowserRaidOwner({
        send(message) {
            sent.push(message);
            return true;
        },
        onReady(relay) {
            packet = relay;
        },
        clock: () => 5,
    });
    t.after(() => owner.close());
    assert.ok(owner.offer(offer));
    assert.equal(
        owner.receive({ type: 'raid-star-lease', epoch: 1, leaseMs: 1000, requestId: 2 }),
        false,
    );
    assert.ok(owner.receive({ type: 'raid-star-lease', epoch: 1, leaseMs: 1000, requestId: 1 }));
    assert.equal(sent[1].type, 'raid-star-started');
    assert.equal(packet, undefined);
    assert.equal(owner.receive({ type: 'raid-star-start-granted', epoch: 0 }), false);
    assert.ok(owner.receive({ type: 'raid-star-start-granted', epoch: 1 }));
    assert.ok(packet.reserve());
    assert.equal(owner.receive({ type: 'raid-star-start-granted', epoch: 1 }), false);
});

test('a delayed lease response cannot revive a fenced browser owner', (t) => {
    let now = 0;
    let fenced = 0;
    const owner = new BrowserRaidOwner({
        send: () => true,
        clock: () => now,
        onFenced: () => fenced++,
    });
    t.after(() => owner.close());
    assert.ok(owner.offer(offer));
    now = 200;
    assert.equal(
        owner.receive({ type: 'raid-star-lease', epoch: 1, leaseMs: 100, requestId: 1 }),
        false,
    );
    assert.equal(fenced, 1);
    assert.equal(
        owner.receive({ type: 'raid-star-lease', epoch: 1, leaseMs: 500, requestId: 1 }),
        false,
    );
});

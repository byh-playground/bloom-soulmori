import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRaidHostWorkerTransport } from '../src/raid/raid-host-worker-transport.js';

test('a late roster update cannot crash a healthy host with a seal already in flight', async () => {
    const sent = [];
    const state = {
        group: { id: 'raid', epoch: 0, hostKind: 'player', hostId: 'host', players: ['host'] },
        sequences: [],
        admissions: [],
        nextTick: 0,
        standbyId: null,
    };
    const transport = createRaidHostWorkerTransport({
        io: { emit() {} },
        playerId: 'host',
        send(packet) {
            sent.push(packet);
            return true;
        },
        onAuthority() {},
        onFault() {},
    });
    try {
        transport.assign(state);
        transport.pulse(100);
        transport.pulse(450);
        await Promise.resolve();

        const seal = sent.find(({ type }) => type === 'raid-host-commit');
        assert(seal, 'browser must have a pending seal before the admission');
        assert(seal.packet.toTick > 2);
        const next = { ...state, admissions: [{ playerId: 'joiner', tick: 2 }] };
        transport.assign(next);

        assert.equal(transport.assignment.admissions[0].tick, 2);
        assert.equal(seal.packet.commands.length, 0);
    } finally {
        transport.close();
    }
});

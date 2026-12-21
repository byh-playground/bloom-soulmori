import assert from 'node:assert/strict';
import test from 'node:test';
import { RaidBrowserPreview } from '../server/raid-browser-preview.js';
import { createRaidDirectory } from '../server/raid-directory.js';
import { createRaidRelay } from '../src/raid/relay/relay-core.js';
import { createBrowserRaidRelay } from '../src/raid/relay/browser-raid-relay.js';

class ControlSocket extends EventTarget {
    readyState = 1;
    bufferedAmount = 0;
    packets = [];
    send(message) {
        this.packets.push(JSON.parse(message));
    }
    respond(packet) {
        this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(packet) }));
    }
    close() {
        if (this.readyState === 3) return;
        this.readyState = 3;
        this.dispatchEvent(new Event('close'));
    }
}

test('a pair skips the last single seat, waits for both sockets and enters the same browser-owned room', async () => {
    const almostFull = createRaidRelay();
    const cold = createRaidRelay();
    const gateway = new RaidBrowserPreview(cold, { mesh: true });
    const rooms = new Map([
        ['raid-1-0', almostFull],
        ['raid-1-1', gateway],
    ]);
    const directory = createRaidDirectory({
        tier: 1,
        count: 2,
        inspect: (id) => rooms.get(id).occupancy(),
        reserve: (id, options) => rooms.get(id).reserve(options),
    });
    for (let i = 0; i < 29; i++) assert.ok(almostFull.reserve());
    const join = async () => {
        const assignment = await directory.assign({ partySize: 2 });
        assert.equal(assignment.route.channelId, 'raid-1-1');
        assert.equal(almostFull.occupancy().occupied, 29);
        const [a, b] = assignment.tickets;
        const connect = (ticket) => {
            const socket = new ControlSocket();
            gateway.connect(socket, {
                channel: 'mesh-raid-1-1',
                ticket,
                resume: false,
                party: true,
            });
            return socket;
        };
        const host = connect(a);
        assert.deepEqual(host.packets, []);
        assert.equal(await gateway.reserve(), null);
        return { host, other: () => connect(b), tickets: assignment.tickets };
    };
    const canceled = await join();
    assert.ok(await gateway.cancelParty(canceled.tickets));
    assert.equal(canceled.host.readyState, 3);
    assert.equal(canceled.other().readyState, 3);
    assert.equal(cold.occupancy().occupied, 0);
    const { host, other, tickets } = await join();
    const guest = other();
    const offer = host.packets.at(-1);
    assert.equal(offer.type, 'raid-star-offer');
    const { epoch, groupId } = offer;
    const browser = createBrowserRaidRelay({ groupId, epoch });
    try {
        host.respond({ ...offer, type: 'raid-star-ready', requestId: 1 });
        host.respond({ type: 'raid-star-started', epoch });
        const local = browser.reserve();
        const reply = () =>
            host.respond(
                browser.seatRequest(
                    host.packets.findLast((packet) => packet.type === 'raid-star-seat'),
                ),
            );
        reply();
        await Promise.resolve();
        const participant = host.packets.at(-1);
        assert.equal(participant.type, 'raid-star-participant');
        assert.ok(!tickets.includes(participant.admission.ticket));
        assert.notEqual(local.ticket, participant.admission.ticket);
        assert.equal(browser.occupancy().occupied, 2);
        const grant = gateway.reserve({ partySize: 2 });
        reply();
        const another = await grant;
        assert.equal(another.tickets.length, 2);
        assert.equal(browser.occupancy().occupied, 4);
        const cancel = gateway.cancelParty(another.tickets);
        reply();
        assert.ok(await cancel);
        assert.equal(browser.occupancy().occupied, 2);
        // An admitted public pair must be independent of a failed arrival from another pair.
        const pending = gateway.reserve({ partySize: 2 });
        reply();
        const fresh = await pending;
        const visitors = fresh.tickets.map((ticket) => {
            const socket = new ControlSocket();
            gateway.connect(socket, { ticket, channel: 'mesh-raid-1-1', party: true });
            return socket;
        });
        assert.deepEqual(
            host.packets.slice(-2).map((p) => p.admission.ticket),
            fresh.tickets,
        );
        visitors[1].close();
        assert.equal(visitors[0].readyState, 3);
        assert.equal(host.readyState, 1);
        assert.equal(guest.readyState, 1);
        reply();
        await Promise.resolve();
        assert.equal(browser.occupancy().occupied, 2);
        host.respond({ type: 'raid-star-edge-open', guest: participant.guest, epoch });
        for (const [index, controlSeat] of [offer.host, participant.guest].entries()) {
            host.respond({
                type: 'raid-mesh-bind',
                epoch,
                roomId: groupId,
                binding: { controlSeat, playerId: 'p' + index, index, connection: 1, activeAt: 1 },
            });
        }
        assert.equal(await gateway.cancelParty(tickets), false);
        guest.close();
        assert.equal(host.readyState, 1);
    } finally {
        host.close();
        guest.close();
        browser.close();
        cold.close();
        almostFull.close();
    }
});

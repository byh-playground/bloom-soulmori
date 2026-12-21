import assert from 'node:assert/strict';
import test from 'node:test';
import { RaidBrowserPreview } from '../server/raid-browser-preview.js';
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

async function prepare(size) {
    const core = createRaidRelay();
    const gateway = new RaidBrowserPreview(core, { mesh: true });
    const { tickets } = await gateway.reserve({ partySize: size });
    const connect = (ticket, party = true) => {
        const socket = new ControlSocket();
        gateway.connect(socket, { channel: 'mesh-private-1-test', ticket, resume: false, party });
        return socket;
    };
    const sockets = tickets.map(() => null);
    for (let i = size - 1; i > 0; i--) {
        sockets[i] = connect(tickets[i]);
        assert.deepEqual(sockets[i].packets, []);
    }
    assert.equal(connect(tickets[1]).readyState, 3);
    assert.equal(connect('unknown').readyState, 3);
    assert.equal(connect(tickets[0], false).readyState, 3);
    assert.equal(await gateway.reserve(), null);
    sockets[0] = connect(tickets[0]);
    const host = sockets[0];
    const offer = host.packets.at(-1);
    assert.equal(offer.type, 'raid-star-offer');
    const { epoch, groupId } = offer;
    const browser = createBrowserRaidRelay({ groupId, epoch });
    host.respond({ ...offer, type: 'raid-star-ready', requestId: 1 });
    host.respond({ type: 'raid-star-started', epoch });
    const local = browser.reserve();
    const request = host.packets.findLast((packet) => packet.type === 'raid-star-seat');
    const reply = browser.seatRequest(request);
    return {
        gateway,
        host,
        offer,
        sockets,
        tickets,
        connect,
        reply,
        browser,
        local,
        core,
        close() {
            for (const s of sockets) s.close();
            browser.close();
            core.close();
        },
    };
}

for (const size of [2, 3, 20]) {
    test(
        'private raid binds all ' +
            size +
            ' players with the slot-zero owner even on reverse arrival',
        async () => {
            const {
                gateway,
                host,
                offer,
                sockets,
                tickets,
                connect,
                reply,
                browser,
                local,
                close,
            } = await prepare(size);
            try {
                host.respond(reply);
                await Promise.resolve();
                const guests = host.packets.filter((p) => p.type === 'raid-star-participant');
                assert.equal(guests.length, size - 1);
                assert.equal(browser.occupancy().occupied, size);
                assert.equal(
                    new Set([local.ticket, ...guests.map((p) => p.admission.ticket)]).size,
                    size,
                );
                const { epoch, groupId } = offer;
                for (const { guest, admission } of guests) {
                    assert.ok(!tickets.includes(admission.ticket));
                    host.respond({ type: 'raid-star-edge-open', guest, epoch });
                }
                const controls = [offer.host, ...guests.map((p) => p.guest)];
                for (const [index, controlSeat] of controls.entries()) {
                    host.respond({
                        type: 'raid-mesh-bind',
                        epoch,
                        roomId: groupId,
                        binding: {
                            controlSeat,
                            playerId: 'p' + index,
                            index,
                            connection: 1,
                            activeAt: 1,
                        },
                    });
                }
                assert.equal(await gateway.cancelParty(tickets), false);
                assert.equal(await gateway.reserve({ partySize: 2 }), null);
                assert.equal(await gateway.reserve(), null);
                assert.equal(connect(tickets[0]).readyState, 3);
                sockets.at(-1).close();
                assert.equal(host.readyState, 1);
            } finally {
                close();
            }
        },
    );
}

test('a private guest leaving during the owner grant cancels every initial participant', async () => {
    const { host, reply, sockets, core, close } = await prepare(3);
    try {
        sockets[2].close();
        host.respond(reply);
        await Promise.resolve();
        assert.ok(sockets.every((s) => s.readyState === 3));
        assert.ok(!host.packets.some((p) => p.type === 'raid-star-participant'));
        assert.equal(core.occupancy().occupied, 0);
    } finally {
        close();
    }
});

test('a partial reservation set cannot cancel the private group', async () => {
    const core = createRaidRelay();
    const gateway = new RaidBrowserPreview(core, { mesh: true });
    assert.equal(await gateway.reserve({ partySize: 21 }), null);
    const { tickets } = await gateway.reserve({ partySize: 3 });
    assert.equal(await gateway.cancelParty(tickets.slice(1)), false);
    assert.equal(await gateway.cancelParty(tickets), true);
    assert.equal(core.occupancy().occupied, 0);
    core.close();
});

import { RAID_CHANNELS, RAID_COMPATIBILITY } from '../../src/raid/network-settings.js';
import { browserRaidChannel } from '../../src/raid/relay/raid-transport-route.js';

// All game documents must finish warmup before the short-lived seat lease starts.
// The rendezvous key is an ephemeral capability, never a player or a room ID.
export function createPartyLobby({ assign, cancel }) {
    const trips = new Map();
    return (socket) => {
        let participant;
        const deadline = setTimeout(() => socket.close(1008, 'Missing party hello'), 5000);
        const drop = () => {
            clearTimeout(deadline);
            participant?.close();
        };
        socket.addEventListener('close', drop);
        socket.addEventListener('error', drop);
        socket.addEventListener('message', ({ data }) => {
            try {
                if (typeof data !== 'string' || data.length > 512)
                    throw Error('Invalid party frame');
                const packet = JSON.parse(data);
                if (participant) return participant.receive(packet);
                const { key, slot, size, maxTier, version, protocol } = packet;
                if (
                    packet.type !== 'join' ||
                    version !== RAID_COMPATIBILITY.version ||
                    protocol !== RAID_COMPATIBILITY.protocol ||
                    typeof key !== 'string' ||
                    !/^[a-f0-9-]{36}$/i.test(key) ||
                    !Number.isInteger(size) ||
                    size < 2 ||
                    size > RAID_CHANNELS.maxPartySize ||
                    !Number.isInteger(slot) ||
                    slot < 0 ||
                    slot >= size ||
                    !Number.isInteger(maxTier) ||
                    maxTier < 1 ||
                    maxTier > 6
                )
                    throw Error('Invalid party hello');
                clearTimeout(deadline);
                if (!trips.has(key)) trips.set(key, createTrip(key, size, trips, assign, cancel));
                participant = trips.get(key).add(socket, packet);
                if (!participant) socket.close(1008, 'Party slot unavailable');
            } catch {
                drop();
                socket.close(1008, 'Invalid party operation');
            }
        });
    };
}

function createTrip(key, size, trips, assign, cancel) {
    const players = new Map();
    let phase = 'joining',
        tier,
        lease;
    const timer = setTimeout(() => finish(false), 40000);
    function finish(success) {
        if (phase === 'closed') return;
        phase = 'closed';
        clearTimeout(timer);
        trips.delete(key);
        if (!success && lease) void cancel(tier, lease).catch(() => {}); // Room also expires unclaimed seats.
        for (const { socket } of players.values()) {
            if (socket.readyState !== 1) continue;
            socket.send(JSON.stringify({ type: success ? 'committed' : 'cancelled' }));
            socket.close(1000, 'Party rendezvous finished');
        }
    }
    function everyone(predicate) {
        return players.size === size && [...players.values()].every(predicate);
    }
    async function reserve() {
        phase = 'reserving';
        const result = await assign(tier, size);
        if (result.status !== 'assigned') return finish(false);
        if (phase === 'closed') return cancel(tier, result);
        lease = result;
        if (!everyone((p) => p.socket.readyState === 1)) return finish(false);
        phase = 'admitting';
        const channel = browserRaidChannel(result.route.channelId, 'mesh');
        for (const [slot, p] of players) {
            p.socket.send(
                JSON.stringify({ type: 'reserved', channel, ticket: result.tickets[slot] }),
            );
        }
    }
    return {
        add(socket, { slot, maxTier, size: expected }) {
            if (phase !== 'joining' || expected !== size || players.has(slot)) return null;
            const member = { socket, maxTier };
            players.set(slot, member);
            if (players.size === size) {
                tier = Math.min(...Array.from(players.values(), (p) => p.maxTier));
                phase = 'warming';
                for (const p of players.values())
                    p.socket.send(JSON.stringify({ type: 'tier', tier }));
            }
            return {
                close: () => finish(false),
                receive(message) {
                    if (phase === 'closed') return;
                    if (phase === 'warming' && message.type === 'ready' && !member.ready) {
                        member.ready = true;
                        if (everyone((p) => p.ready)) void reserve().catch(() => finish(false));
                    } else if (
                        phase === 'admitting' &&
                        message.type === 'admitted' &&
                        !member.admitted
                    ) {
                        member.admitted = true;
                        if (everyone((p) => p.admitted)) finish(true);
                    } else finish(false);
                },
            };
        },
    };
}

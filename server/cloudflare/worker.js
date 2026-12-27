import { createPartyLobby } from '../../src/vendor/community/community.generated.js';
import { RaidBrowserPreview } from '../raid-browser-preview.js';
import { DurableObject } from 'cloudflare:workers';
import { createCloudflareRelayAdapter } from '../../src/vendor/gamekit/game-server-cloudflare.js';
import { RaidDirectory } from '../raid-directory.js';
import { CHANNEL_JOIN_CLOSE_CODES } from '../../src/vendor/gamekit/transport.js';
import { RAID_CHANNELS, RAID_COMPATIBILITY } from '../../src/raid/network-settings.js';
import { RAID_RELAY_CLOCK } from '../../src/raid/relay/relay-clock.js';
import { createRaidRelay } from '../../src/raid/relay/relay-core.js';
import { RaidTransportRoute } from '../../src/raid/relay/raid-transport-route.js';

class RaidWorkerPolicy {
    static validTier(tier) {
        return Number.isInteger(tier) && tier >= 1 && tier <= 6;
    }
    static previewEnabled(env) {
        return env.SOULMORI_BROWSER_STAR_PREVIEW === '1';
    }
    static meshPreviewEnabled(env) {
        return env.SOULMORI_BROWSER_MESH_PREVIEW === '1';
    }
    static roomScope(name, mode) {
        return [RAID_COMPATIBILITY.protocol, RAID_COMPATIBILITY.version, mode, name].join(':');
    }
    static previewHeaders(mode) {
        return mode === 'wss'
            ? undefined
            : { 'x-raid-browser-preview': mode === 'mesh' ? 'mesh' : '1' };
    }
    static enabled(env) {
        return env.SOULMORI_ENABLED !== '0';
    }
    static count(env) {
        return Math.min(
            16,
            Math.max(1, Math.floor(Number(env.SOULMORI_CHANNELS) || RAID_CHANNELS.maxChannels)),
        );
    }
    static health(env) {
        return {
            ...RAID_COMPATIBILITY,
            available: RaidWorkerPolicy.enabled(env),
            commit: env.BLOOM_RELAY_COMMIT,
        };
    }
    static internalRoomMode(request, env) {
        const header = request.headers.get('x-raid-browser-preview');
        if (header === 'mesh' && RaidWorkerPolicy.meshPreviewEnabled(env)) return 'mesh';
        if (header === '1' && RaidWorkerPolicy.previewEnabled(env)) return 'star';
        return 'wss';
    }
    static externalRoomMode(url, env) {
        const requested = url.searchParams.get('browserStar');
        const channel = url.searchParams.get('channel');
        const ticket = url.searchParams.get('ticket');
        const preferred = RaidTransportRoute.requestedRaidTransport({ channel, ticket, requested });
        if (preferred === 'mesh' && !RaidWorkerPolicy.meshPreviewEnabled(env))
            return new Response('Mesh preview unavailable', { status: 503 });
        if (preferred !== 'star' || RaidWorkerPolicy.previewEnabled(env)) return preferred;
        if (requested === 'preview' || (channel && ticket))
            return new Response('Browser relay unavailable', { status: 503 });
        return 'wss';
    }
}
// The GameKit Durable Object and its WebSocket adapter share one admission owner.
class RoomAdmissions {
    #bySocket = new WeakMap();
    remember(socket, admission) {
        this.#bySocket.set(socket, admission);
    }
    read(socket) {
        return this.#bySocket.get(socket);
    }
}
const admissions = new RoomAdmissions();
class RoomNamespace {
    #env;
    constructor(env) {
        this.#env = env;
    }
    room(name, mode) {
        const namespace = this.#env.SOULMORI_ROOM;
        return namespace.get(namespace.idFromName(RaidWorkerPolicy.roomScope(name, mode)), {
            locationHint: 'apac-ne',
        });
    }
}

const adapter = createCloudflareRelayAdapter({
    durableObjectBase: DurableObject,
    binding: 'SOULMORI_ROOM',
    ...RAID_RELAY_CLOCK,
    selectRoom: () => ({ name: 'health', locationHint: 'apac-ne' }),
    createCore() {
        const core = createRaidRelay();
        return {
            ...core,
            get size() {
                return core.size;
            },
            connect(socket) {
                return core.connect(socket, admissions.read(socket));
            },
        };
    },
    readHealth: (_core, env) => RaidWorkerPolicy.health(env),
});

export class SoulmoriRoom extends adapter.Room {
    #directories = new Map();
    #rooms;
    #previewGateway;
    #partyLobby;
    connectParty(socket) {
        this.#partyLobby ??= createPartyLobby({
            ...RAID_COMPATIBILITY,
            maxPartySize: RAID_CHANNELS.maxPartySize,
            validateMeta: RaidWorkerPolicy.validTier,
            negotiate: (tiers) => Math.min(...tiers),
            assign: async (tier, partySize) => {
                // This room is never registered in the public tier directory.
                const channelId = 'private-' + tier + '-' + crypto.randomUUID();
                const lease = await this.roomRequest(channelId, 'reserve', { partySize }, 'mesh');
                if (!lease || lease.tickets?.length !== partySize) return { status: 'unavailable' };
                return {
                    ...lease,
                    status: 'assigned',
                    channel: RaidTransportRoute.browserRaidChannel(channelId, 'mesh'),
                };
            },
            cancel: (_tier, lease) =>
                this.roomRequest(
                    RaidTransportRoute.raidRoomId(lease.channel),
                    'cancel-party',
                    lease,
                    'mesh',
                ),
        });
        this.#partyLobby(socket);
    }

    getBrowserPreview(mode) {
        this.#previewGateway ??= new RaidBrowserPreview(
            {
                reserve: (options) => this.runtime.inspect().reserve(options),
                cancelReservation: (ticket) => this.runtime.inspect().cancelReservation(ticket),
                occupancy: () => this.runtime.inspect().occupancy(),
                connect: (socket) => this.runtime.connect(socket),
            },
            {
                handoff: this.env.SOULMORI_BROWSER_STAR_HANDOFF === '1',
                mesh: mode === 'mesh',
            },
        );
        return this.#previewGateway;
    }

    async roomRequest(channelId, endpoint, options = {}, mode = 'wss') {
        const url = new URL('https://internal/' + endpoint);
        if (options.partySize !== undefined)
            url.searchParams.set('party', String(options.partySize));
        if (options.emptyBattle) url.searchParams.set('emptyBattle', '1');
        if (options.playingOnly) url.searchParams.set('playingOnly', '1');
        const response = await (this.#rooms ??= new RoomNamespace(this.env))
            .room(channelId, mode)
            .fetch(url, {
                method: 'POST',
                headers: RaidWorkerPolicy.previewHeaders(mode),
                body: endpoint === 'cancel-party' ? JSON.stringify(options.tickets) : undefined,
                signal: AbortSignal.timeout(1500),
            });
        if (!response.ok) throw Error('Channel unavailable');
        return response.json();
    }

    directory(tier, mode = 'wss') {
        if (!this.#directories.has(tier)) {
            this.#directories.set(
                tier,
                new RaidDirectory({
                    tier,
                    count: RaidWorkerPolicy.count(this.env),
                    inspect: (id) => this.roomRequest(id, 'occupancy', {}, mode),
                    reserve: (id, options) => this.roomRequest(id, 'reserve', options, mode),
                }),
            );
        }
        return this.#directories.get(tier);
    }
    async handleCapacity(url, mode, capacity, request) {
        if (url.pathname === '/cancel-party' && mode === 'mesh') {
            return Response.json(await capacity.cancelParty(await request.json()));
        }
        if (url.pathname === '/occupancy') {
            return Response.json(await capacity.occupancy());
        }
        if (url.pathname === '/reserve') {
            return Response.json(
                await capacity.reserve({
                    partySize:
                        mode === 'mesh' && url.searchParams.has('party')
                            ? Number(url.searchParams.get('party'))
                            : undefined,
                    emptyBattle: url.searchParams.get('emptyBattle') === '1',
                    playingOnly: url.searchParams.get('playingOnly') === '1',
                }),
            );
        }
        if (url.pathname === '/assign') {
            return Response.json(
                await this.directory(Number(url.searchParams.get('tier')), mode).assign({
                    previousChannelId: url.searchParams.get('previous') ?? undefined,
                }),
            );
        }
        return new Response('Not found', { status: 404 });
    }
    async fetch(request) {
        const url = new URL(request.url);
        if (!RaidWorkerPolicy.enabled(this.env))
            return new Response('Unavailable', { status: 503 });
        const mode = RaidWorkerPolicy.internalRoomMode(request, this.env);
        if (
            url.pathname === '/party' &&
            request.headers.get('Upgrade')?.toLowerCase() === 'websocket'
        ) {
            const [client, server] = Object.values(new WebSocketPair());
            server.accept();
            this.connectParty(server);
            return new Response(null, { status: 101, webSocket: client });
        }
        const capacity = mode === 'wss' ? this.runtime.inspect() : this.getBrowserPreview(mode);
        if (request.method === 'POST') return this.handleCapacity(url, mode, capacity, request);
        if (url.pathname !== '/multiplayer') return super.fetch(request);
        if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket')
            return new Response('WebSocket required', { status: 426 });
        const [client, server] = Object.values(new WebSocketPair());
        // Match the relay's synchronous binary input path on Workers, where the default is Blob.
        server.binaryType = 'arraybuffer';
        server.accept();
        admissions.remember(server, {
            ticket: request.headers.get('x-raid-ticket'),
            channel: request.headers.get('x-raid-channel'),
            party: request.headers.get('x-raid-party') === '1',
            resume: request.headers.get('x-raid-resume') === '1',
        });
        if (mode !== 'wss') capacity.connect(server, admissions.read(server));
        else this.runtime.connect(server);
        return new Response(null, { status: 101, webSocket: client });
    }
}

// A full directory is not an offline fallback. Resume never reallocates a seat.
class RaidWorkerIngress {
    #env;
    #rooms;
    constructor(env) {
        this.#env = env;
        this.#rooms = new RoomNamespace(env);
    }
    async #resolveRoomAssignment(url, tier, mode) {
        const env = this.#env;

        const channel = url.searchParams.get('channel');
        const ticket = url.searchParams.get('ticket');
        if (url.searchParams.has('partyChannel') || url.searchParams.has('partyTicket')) {
            const dest = url.searchParams.get('partyChannel'),
                code = url.searchParams.get('partyTicket');
            if (
                channel ||
                ticket ||
                mode !== 'mesh' ||
                !dest ||
                !code ||
                code.length > 256 ||
                !RaidTransportRoute.isPrivateRaidChannel(dest, tier)
            )
                return new Response('Invalid party admission', { status: 400 });
            return { channel: dest, ticket: code, resume: false, party: true };
        }
        if (Boolean(channel) !== Boolean(ticket))
            return new Response('Incomplete credentials', { status: 400 });
        const resume = Boolean(channel && ticket);
        if (resume) {
            if (
                !RaidTransportRoute.isPrivateRaidChannel(channel, tier) &&
                !RaidDirectory.names(tier, RaidWorkerPolicy.count(env)).includes(
                    RaidTransportRoute.raidRoomId(channel),
                )
            ) {
                const [client, server] = Object.values(new WebSocketPair());
                server.accept();
                server.close(CHANNEL_JOIN_CLOSE_CODES.invalidSession, 'Unknown channel');
                return new Response(null, { status: 101, webSocket: client });
            }
            return { channel, ticket, resume };
        }
        const assignment = new URL('https://internal/assign');
        assignment.searchParams.set('tier', String(tier));
        const previous = url.searchParams.get('previous');
        if (previous && RaidTransportRoute.raidTransportKind(previous) === mode)
            assignment.searchParams.set('previous', RaidTransportRoute.raidRoomId(previous));
        const assigned = await this.#rooms.room('directory-' + tier, mode).fetch(assignment, {
            method: 'POST',
            headers: RaidWorkerPolicy.previewHeaders(mode),
        });
        const result = await assigned.json();
        if (result.status !== 'assigned') {
            // A full channel is not an offline fallback.
            return new Response('All channels full or unavailable', { status: 503 });
        }
        return {
            channel:
                mode === 'wss'
                    ? result.route.channelId
                    : RaidTransportRoute.browserRaidChannel(result.route.channelId, mode),
            ticket: result.ticket,
            resume,
        };
    }

    async fetch(request) {
        const env = this.#env;
        const url = new URL(request.url);
        if (url.pathname === '/health' && request.method === 'GET') {
            return Response.json(RaidWorkerPolicy.health(env), {
                headers: { 'access-control-allow-origin': '*', 'cache-control': 'no-store' },
            });
        }
        if (
            url.pathname === '/party' &&
            request.method === 'GET' &&
            RaidWorkerPolicy.enabled(env) &&
            RaidWorkerPolicy.meshPreviewEnabled(env) &&
            request.headers.get('Upgrade')?.toLowerCase() === 'websocket'
        ) {
            return this.#rooms.room('party-lobby', 'mesh').fetch(request);
        }
        if (url.pathname !== '/multiplayer' || request.method !== 'GET')
            return new Response('Not found', { status: 404 });
        if (!RaidWorkerPolicy.enabled(env)) return new Response('Unavailable', { status: 503 });
        if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket')
            return new Response('WebSocket required', { status: 426 });
        const tier = Number(url.searchParams.get('tier'));
        if (!RaidWorkerPolicy.validTier(tier)) return new Response('Invalid tier', { status: 400 });
        const mode = RaidWorkerPolicy.externalRoomMode(url, env);
        if (mode instanceof Response) return mode;
        const assignment = await this.#resolveRoomAssignment(url, tier, mode);
        if (assignment instanceof Response) return assignment;
        const { channel, ticket, resume } = assignment;
        const headers = new Headers(request.headers);
        headers.set('x-raid-party', assignment.party ? '1' : '0');
        headers.set('x-raid-ticket', ticket);
        headers.set('x-raid-resume', resume ? '1' : '0');
        headers.set('x-raid-channel', channel);
        headers.delete('x-raid-browser-preview');
        const scope = RaidWorkerPolicy.previewHeaders(mode);
        if (scope) headers.set('x-raid-browser-preview', scope['x-raid-browser-preview']);
        return this.#rooms
            .room(RaidTransportRoute.raidRoomId(channel), mode)
            .fetch(new Request(request, { headers }));
    }
}
export default {
    fetch(request, env) {
        return new RaidWorkerIngress(env).fetch(request);
    },
};

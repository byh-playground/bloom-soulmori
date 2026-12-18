import { RaidBrowserPreview } from '../raid-browser-preview.js';
import { DurableObject } from 'cloudflare:workers';
import { createCloudflareRelayAdapter } from '../../src/vendor/gamekit/game-server-cloudflare.js';
import { createRaidDirectory, raidRoomNames } from '../raid-directory.js';
import { CHANNEL_JOIN_CLOSE_CODES } from '../../src/vendor/gamekit/transport.js';
import { RAID_CHANNELS, RAID_COMPATIBILITY } from '../../src/raid/network-settings.js';
import { RAID_RELAY_CLOCK } from '../../src/raid/relay/relay-clock.js';
import { createRaidRelay } from '../../src/raid/relay/relay-core.js';
import {
    browserRaidChannel,
    isBrowserRaidChannel,
    raidRoomId,
    wantsBrowserRaid,
} from '../../src/raid/relay/raid-transport-route.js';

const previewEnabled = (env) => env.SOULMORI_BROWSER_STAR_PREVIEW === '1';
const previewRoom = (name, preview) => (preview ? 'browser-preview-' + name : name);
const enabled = (env) => env.SOULMORI_ENABLED !== '0';
const count = (env) =>
    Math.min(
        16,
        Math.max(1, Math.floor(Number(env.SOULMORI_CHANNELS) || RAID_CHANNELS.maxChannels)),
    );
const stub = (env, name) =>
    env.SOULMORI_ROOM.get(env.SOULMORI_ROOM.idFromName(name), { locationHint: 'apac-ne' });
const health = (env) => ({
    ...RAID_COMPATIBILITY,
    available: enabled(env),
    commit: env.BLOOM_RELAY_COMMIT,
});
const admission = new WeakMap();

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
                return core.connect(socket, admission.get(socket));
            },
        };
    },
    readHealth: (_core, env) => health(env),
});

export class SoulmoriRoom extends adapter.Room {
    directories = new Map();
    previewGateway;

    getBrowserPreview() {
        this.previewGateway ??= new RaidBrowserPreview(
            {
                reserve: (options) => this.runtime.inspect().reserve(options),
                occupancy: () => this.runtime.inspect().occupancy(),
                connect: (socket) => this.runtime.connect(socket),
            },
            {
                handoff: this.env.SOULMORI_BROWSER_STAR_HANDOFF === '1',
            },
        );
        return this.previewGateway;
    }

    async roomRequest(channelId, endpoint, options = {}, preview = false) {
        const url = new URL('https://internal/' + endpoint);
        if (options.emptyBattle) url.searchParams.set('emptyBattle', '1');
        if (options.playingOnly) url.searchParams.set('playingOnly', '1');
        const response = await stub(this.env, previewRoom(channelId, preview)).fetch(url, {
            method: 'POST',
            headers: preview ? { 'x-raid-browser-preview': '1' } : undefined,
            signal: AbortSignal.timeout(1500),
        });
        if (!response.ok) throw Error('Channel unavailable');
        return response.json();
    }

    directory(tier, preview = false) {
        if (!this.directories.has(tier)) {
            this.directories.set(
                tier,
                createRaidDirectory({
                    tier,
                    count: count(this.env),
                    inspect: (id) => this.roomRequest(id, 'occupancy', {}, preview),
                    reserve: (id, options) => this.roomRequest(id, 'reserve', options, preview),
                }),
            );
        }
        return this.directories.get(tier);
    }
    async fetch(request) {
        const url = new URL(request.url);
        if (!enabled(this.env)) return new Response('Unavailable', { status: 503 });
        const preview =
            previewEnabled(this.env) && request.headers.get('x-raid-browser-preview') === '1';
        const capacity = preview ? this.getBrowserPreview() : this.runtime.inspect();
        if (url.pathname === '/occupancy' && request.method === 'POST') {
            return Response.json(await capacity.occupancy());
        }
        if (url.pathname === '/reserve' && request.method === 'POST') {
            return Response.json(
                await capacity.reserve({
                    emptyBattle: url.searchParams.get('emptyBattle') === '1',
                    playingOnly: url.searchParams.get('playingOnly') === '1',
                }),
            );
        }
        if (url.pathname === '/assign' && request.method === 'POST') {
            return Response.json(
                await this.directory(Number(url.searchParams.get('tier')), preview).assign({
                    previousChannelId: url.searchParams.get('previous') ?? undefined,
                }),
            );
        }
        if (url.pathname !== '/multiplayer') return super.fetch(request);
        if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket')
            return new Response('WebSocket required', { status: 426 });
        const [client, server] = Object.values(new WebSocketPair());
        // Match the relay's synchronous binary input path on Workers, where the default is Blob.
        server.binaryType = 'arraybuffer';
        server.accept();
        admission.set(server, {
            ticket: request.headers.get('x-raid-ticket'),
            channel: request.headers.get('x-raid-channel'),
            resume: request.headers.get('x-raid-resume') === '1',
        });
        if (preview) capacity.connect(server, admission.get(server));
        else this.runtime.connect(server);
        return new Response(null, { status: 101, webSocket: client });
    }
}

// A full directory is not an offline fallback. Resume never reallocates a seat.
async function resolveRoomAssignment(url, env, tier, preview) {
    const channel = url.searchParams.get('channel');
    const ticket = url.searchParams.get('ticket');
    const resume = Boolean(channel && ticket);
    if (resume) {
        if (!raidRoomNames(tier, count(env)).includes(raidRoomId(channel))) {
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
    if (previous && isBrowserRaidChannel(previous) === preview)
        assignment.searchParams.set('previous', raidRoomId(previous));
    const assigned = await stub(env, previewRoom('directory-' + tier, preview)).fetch(assignment, {
        method: 'POST',
        headers: preview ? { 'x-raid-browser-preview': '1' } : undefined,
    });
    const result = await assigned.json();
    if (result.status !== 'assigned') {
        // A full channel is not an offline fallback.
        return new Response('All channels full or unavailable', { status: 503 });
    }
    return {
        channel: preview ? browserRaidChannel(result.route.channelId) : result.route.channelId,
        ticket: result.ticket,
        resume,
    };
}

export default {
    async fetch(request, env) {
        const url = new URL(request.url);
        if (url.pathname === '/health' && request.method === 'GET') {
            return Response.json(health(env), {
                headers: { 'access-control-allow-origin': '*', 'cache-control': 'no-store' },
            });
        }
        if (url.pathname !== '/multiplayer' || request.method !== 'GET')
            return new Response('Not found', { status: 404 });
        if (!enabled(env)) return new Response('Unavailable', { status: 503 });
        if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket')
            return new Response('WebSocket required', { status: 426 });
        const tier = Number(url.searchParams.get('tier'));
        if (!Number.isInteger(tier) || tier < 1 || tier > 6)
            return new Response('Invalid tier', { status: 400 });
        const mode = url.searchParams.get('browserStar');
        const channelParam = url.searchParams.get('channel');
        const ticketParam = url.searchParams.get('ticket');
        const preferred = wantsBrowserRaid({
            channel: channelParam,
            ticket: ticketParam,
            requested: mode,
        });
        // Killing new browser admissions never reassigns a previously minted browser ticket.
        if (
            preferred &&
            !previewEnabled(env) &&
            (mode === 'preview' || (channelParam && ticketParam))
        )
            return new Response('Browser relay unavailable', { status: 503 });
        const preview = preferred && previewEnabled(env);
        const assignment = await resolveRoomAssignment(url, env, tier, preview);
        if (assignment instanceof Response) return assignment;
        const { channel, ticket, resume } = assignment;
        const headers = new Headers(request.headers);
        headers.set('x-raid-ticket', ticket);
        headers.set('x-raid-resume', resume ? '1' : '0');
        headers.set('x-raid-channel', channel);
        if (preview) headers.set('x-raid-browser-preview', '1');
        else headers.delete('x-raid-browser-preview');
        return stub(env, previewRoom(raidRoomId(channel), preview)).fetch(
            new Request(request, { headers }),
        );
    },
};

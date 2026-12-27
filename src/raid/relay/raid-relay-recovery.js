import { RaidPeerRoster } from './raid-relay-checkpoint-start.js';
import { RegionInputHost } from '../../vendor/gamekit/multiplayer.js';
import * as gameServer from '../../vendor/gamekit/game-server.js';
import { RAID_CHANNELS } from '../network-settings.js';
import { RaidRelayPeer } from './relay-wire.js';

export async function prepareRaidCutover({
    boundary,
    nextEpoch,
    capsule,
    snapshotHash,
    settings,
    seatOptions,
}) {
    const recoverSeats = Reflect.get(gameServer, 'restoreChannelSeats');
    if (
        !capsule ||
        typeof recoverSeats !== 'function' ||
        typeof RegionInputHost.restoreRecovery !== 'function' ||
        typeof capsule.snapshot !== 'string' ||
        capsule.snapshot.length > RAID_CHANNELS.snapshotBytes ||
        typeof capsule.inputState !== 'string' ||
        typeof capsule.seatState !== 'string' ||
        !Array.isArray(capsule.peers) ||
        capsule.peers.length > settings.capacity ||
        !Array.isArray(capsule.admissions) ||
        !Array.isArray(capsule.events) ||
        !Number.isSafeInteger(capsule.seed) ||
        capsule.seed < 0 ||
        !Number.isSafeInteger(capsule.generation) ||
        capsule.generation < 1
    )
        throw Error('Incomplete raid cutover state');
    const digest = async (raw) => {
        const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
        return [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
    };
    const [worldHash, sha256Input, sha256Seats] = await Promise.all([
        digest(capsule.snapshot),
        digest(capsule.inputState),
        digest(capsule.seatState),
    ]);
    if (worldHash !== snapshotHash) throw Error('Raid cutover snapshot hash mismatch');
    const world = JSON.parse(capsule.snapshot);
    const source = JSON.parse(capsule.inputState);
    const seatSource = JSON.parse(capsule.seatState);
    if (
        world.simTick !== boundary.through ||
        source.group.id !== boundary.roomId ||
        source.group.epoch !== boundary.epoch ||
        !Array.isArray(seatSource.entries) ||
        !Array.isArray(world.players)
    )
        throw Error('Inconsistent raid cutover boundary');
    const host = await RegionInputHost.restoreRecovery(capsule.inputState, {
        group: source.group,
        nextTick: boundary.through,
        sha256: sha256Input,
        options: settings.inputLimits,
    });
    const seats = await recoverSeats(capsule.seatState, {
        roomId: boundary.roomId,
        epoch: boundary.epoch,
        cutoffAt: seatSource.cutoffAt,
        nextEpoch,
        sha256: sha256Seats,
        options: seatOptions,
    });
    const peers = recoverPeers(capsule, seatSource, world, host, boundary.through);
    return {
        host,
        seats,
        peers,
        seed: capsule.seed,
        generation: capsule.generation,
        admissions: capsule.admissions,
        events: capsule.events,
        checkpoint: { tick: boundary.through, snapshot: capsule.snapshot },
        commands: host.readOpenReservations(),
        worldHash,
    };
}

function recoverPeers(capsule, seatSource, world, host, through) {
    const peers = new RaidPeerRoster();
    const known = new Set(seatSource.entries.map(([ticket]) => ticket));
    for (const peer of capsule.peers) {
        if (!known.has(peer.ticket) || peers.has(peer.ticket) || host.playerIndex(peer.id) == null)
            throw Error('Inconsistent raid cutover seat identity');
        const admission =
            world.players.find((player) => player.id === peer.id) ??
            capsule.events.find(
                (event) =>
                    event.type === 'join' && event.playerId === peer.id && event.tick >= through,
            );
        if (!admission) throw Error('Cutover seat missing from world checkpoint');
        peers.set(
            peer.ticket,
            new RaidRelayPeer({
                ...peer,
                socket: null,
                streaming: false,
                admitted: true,
                nextEmoteAt: -Infinity,
                expires: peer.expires ?? seatSource.cutoffAt + RAID_CHANNELS.reconnectMs,
            }),
        );
    }
    return peers;
}

export function captureRaidCutover({
    host,
    seats,
    leave,
    drain,
    peers,
    seed,
    generation,
    admissions,
    events,
    nonce,
}) {
    if (
        !host ||
        drain !== null ||
        typeof host.captureRecovery !== 'function' ||
        typeof seats.captureRecovery !== 'function' ||
        [...peers.values()].some((peer) => peer.socket && (!peer.streaming || !peer.admitted))
    )
        return null;
    const donor = [...peers.values()].find(
        (peer) =>
            peer.id === host.group.players[0] && peer.streaming && peer.socket?.readyState === 1,
    );
    if (!donor) return null;
    const group = host.group;
    const through = host.nextTick;
    if (!through) return null;
    if (leave && !seats.disconnect(donor.ticket, donor.connection, { hold: false })) return null;
    const seatState = seats.captureRecovery({ roomId: group.id, epoch: group.epoch });
    const inputState = host.captureRecovery();
    const metadata = {
        seatState,
        inputState,
        seed,
        generation,
        admissions,
        events: [
            ...events.filter((event) => event.tick >= through),
            ...(leave ? [{ type: 'leave', playerId: donor.id, tick: through }] : []),
        ],
        peers: [...peers.values()]
            .filter((peer) => peer.admitted && (!leave || peer !== donor))
            .map((peer) => ({
                id: peer.id,
                ticket: peer.ticket,
                meta: peer.meta,
                activation: peer.activation,
                emoteSent: peer.emoteSent,
                expires: peer.socket ? null : peer.expires,
            })),
    };
    return waitForExactCheckpoint(donor, nonce, through, metadata);
}

function waitForExactCheckpoint(donor, nonce, through, metadata) {
    let accept;
    const capsule = new Promise((resolve) => {
        const id = nonce();
        let timer;
        const retry = () => donor.send({ type: 'checkpoint-request', id, exactTick: through });
        const finish = (snapshot) => {
            clearInterval(timer);
            clearTimeout(timeout);
            resolve(snapshot ? { ...metadata, snapshot } : null);
        };
        accept = (peer, message) => {
            if (
                peer !== donor ||
                message.type !== 'checkpoint' ||
                message.id !== id ||
                message.tick !== through ||
                typeof message.snapshot !== 'string' ||
                message.snapshot.length > RAID_CHANNELS.snapshotBytes
            )
                return;
            finish(message.snapshot);
        };
        const timeout = setTimeout(() => finish(null), 600);
        timer = setInterval(retry, 50);
        retry();
    });
    return { through, capsule, accept };
}

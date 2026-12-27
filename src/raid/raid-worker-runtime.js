import { RaidJournal } from './raid-journal.js';
import { processAuthorityEdge, retryAuthorityEdge } from './raid-authority-edge.js';
import { createWorkerRaidSocketFactory } from './relay/worker-raid-socket.js';
import { createRaidConnection } from './online-client.js';
import { createRaidHeadlessWorld } from './raid-headless-world.js';
import { writeRaidWorkerFrame } from './raid-worker-frame.js';
import { neutralRaidInput } from './raid-input.js';
import { validRaidCommand } from './simulation/participant.js';
import { ConfirmedRaidSettlement } from './settlement.js';
import { projectRaidWorkerHud } from './raid-worker-hud-state.js';
import { projectRaidBossView } from './raid-worker-boss-view.js';

function handleControls(online, state, { generation, held, edge }) {
    if (generation !== state.generation || !online.ready || state.hidden) return;
    if (!validRaidCommand(held) || held[2] !== 0) return;
    state.pendingHeld = held;
    const sentHeld = flushHeld(online, state);
    if (validRaidCommand(edge) && edge[2] !== 0)
        processAuthorityEdge(online, state, edge, sentHeld);
}

function flushHeld(online, state) {
    const payload = state.pendingHeld;
    if (!payload || !online.ready) return false;
    const held = (payload[0] << 8) | payload[1];
    if (held !== state.held && !online.submit(payload)) return false;
    state.held = held;
    state.pendingHeld = null;
    return true;
}

function startRecording(io, init, message, playerId) {
    if (
        !init.record ||
        message.tick !== 0 ||
        message.snapshot ||
        message.group.players[0] !== playerId
    )
        return null;
    const meta = { mode: 'online', matchId: message.group.id, seed: message.seed };
    const journal = new RaidJournal({ ...init, ...meta });
    io.emit({ type: 'record-start', meta });
    return journal;
}

function createAuthorityConnection({ io, init, connection, visibility, world, state }) {
    let journal;
    let finished = false;
    const { encounter } = world;
    const online = createRaidConnection({
        ...connection,
        visibility,
        onWelcome(playerId) {
            world.welcome(playerId);
            io.emit({ type: 'seat', playerId });
        },
        onCredentials(credentials) {
            io.emit({ type: 'credentials', credentials });
        },
        onMissedRound() {
            io.emit({ type: 'missed-round' });
        },
        onEmote(playerId, bytes) {
            io.emit({ type: 'emote', playerId, bytes });
        },
        onState(status, failed) {
            state.held = null;
            state.pendingHeld = state.pendingAuthorityEdge = null;
            state.generation++;
            io.emit({
                type: 'status',
                status,
                failed,
                ready: status === '온라인',
                generation: state.generation,
            });
        },
        onStart(message) {
            world.prime(message);
            if (journal) io.emit({ type: 'record-interrupted' });
            journal = startRecording(io, init, message, online.playerId);
            finished = false;
            state.roomKey = undefined;
        },
        onRestore(snapshot) {
            journal?.rewind(snapshot.simTick);
            world.restore(snapshot);
        },
        onTick(commands, context) {
            world.tick(commands, context);
            journal?.observe(context.tick, commands, context.membership, world);
        },
        onCheckpoint: world.checkpoint,
        onConfirmedBoundary(boundary) {
            world.publishLoot(boundary);
            const record = journal?.confirm(boundary);
            if (record) {
                journal = null;
                io.emit({ type: 'record-complete', record });
            }
            const { raid, boss } = encounter;
            if (!finished && raid.finishedAt != null && raid.finishedAt < boundary) {
                finished = true;
                online.finish();
                io.emit({
                    type: 'terminal',
                    facts: ConfirmedRaidSettlement.readFacts({
                        units: world.units,
                        player: world.readLocal(),
                        raid,
                        boss,
                        loot: world.dungeon.lootHistory.readConfirmedLoot(),
                        depth: world.dungeon.dungeon.depth,
                    }),
                });
            }
        },
    });
    return online;
}

function bindCommands({ io, online, visibility, diagnostic, state, advance, carrier }) {
    return {
        command(message) {
            if (carrier?.receive(message)) return;
            switch (message.type) {
                case 'open':
                    if (state.running) return;
                    state.running = true;
                    state.timer = setInterval(advance, 10);
                    void online.connect().catch((error) =>
                        io.emit({
                            type: 'join-error',
                            error: error.message,
                            channel: error.channel,
                        }),
                    );
                    break;
                case 'controls':
                    handleControls(online, state, message);
                    break;
                case 'emote':
                    if (message.generation === state.generation) online.sendEmote(message.bytes);
                    break;
                case 'visibility':
                    if ((message.hidden === true) === visibility.hidden) break;
                    visibility.hidden = state.hidden = message.hidden === true;
                    // A background tab releases movement, not its raid seat.
                    if (state.hidden) {
                        state.pendingAuthorityEdge = null;
                        state.pendingHeld = neutralRaidInput();
                        flushHeld(online, state);
                    }
                    visibility.dispatchEvent(new Event('visibilitychange'));
                    break;
                case 'suspend':
                    online.suspend();
                    break;
                case 'diagnostic':
                    if (online.ready)
                        io.emit({
                            type: 'diagnostic',
                            id: message.id,
                            tick: online.tick,
                            confirmedBacklog: online.connection.confirmedBacklog,
                            ...online.connection.badgeMetrics(),
                        });
                    break;
                case 'checkpoint':
                    // Explicit QA only, never part of the visual mailbox.
                    if (diagnostic && online.ready)
                        state.capture = { id: message.id, tick: message.tick };
                    break;
            }
        },
        close() {
            state.running = false;
            clearInterval(state.timer);
            online.close();
        },
    };
}

function readProjectedScene(world) {
    const {
        dungeon: { dungeon },
        players,
        units,
    } = world;
    const key = dungeon.roomKey;
    const actorSignature = units.map((u) => u.id).join(',');
    return {
        signature: key + ':' + actorSignature,
        snapshot(epoch) {
            const { depth, entry, trap, active, frameRoster } = dungeon;
            const seats = new Map([...players].map(([id, body]) => [body, id]));
            const archers = units.map((u) => ({
                id: u.id,
                seat: seats.get(u) ?? null,
                nickname: u.nickname ?? null,
                look: u.participant.profile.look,
                ownerId: u.ownerId,
                soul: u.isUserSoul,
                player: u.isPlayer,
            }));
            return {
                type: 'scene',
                epoch,
                roomKey: key,
                depth,
                entry,
                trap,
                active,
                roster: frameRoster,
                archers,
            };
        },
    };
}

function publishProjection(world, io, state, epoch) {
    const hud = projectRaidWorkerHud(world);
    io.emit({ type: 'hud', epoch, ...hud });
    const encounter = projectRaidBossView(world);
    if (encounter) io.emit({ type: 'boss-view', epoch, ...encounter });
    const trap = world.dungeon.dungeon.trapFrame();
    const trapKey = trap ? epoch + ':' + trap.key + ':' + Number(trap.live) : null;
    if (trapKey !== state.trapKey) {
        state.trapKey = trapKey;
        io.emit({ type: 'trap', epoch, frame: trap });
    }
    const { fieldLoot } = world.dungeon;
    if (state.lootRevision === fieldLoot.revision && state.lootEpoch === epoch) return;
    state.lootRevision = fieldLoot.revision;
    state.lootEpoch = epoch;
    io.emit({
        type: 'drops',
        epoch,
        revision: state.lootRevision,
        drops: fieldLoot.drops.map(({ key, rollSeed, rarity, x, z }) => ({
            key,
            rollSeed,
            rarity,
            x,
            z,
        })),
    });
}

export function createSimulationRuntime(io, init) {
    const visibility = new EventTarget();
    visibility.hidden = false;
    let epoch = 0;
    const state = { generation: 0, roomKey: undefined, running: false, timer: null, capture: null };
    const effects = [];
    const world = createRaidHeadlessWorld(init, {
        onFx: (kind, data) => effects.push({ kind, data }),
        onLoot: (data) => io.emit({ type: 'loot', data }),
    });
    const carrier = init.connection.useWindowCarrier
        ? createWorkerRaidSocketFactory((packet) => io.emit(packet))
        : null;
    const online = createAuthorityConnection({
        io,
        init,
        connection: { ...init.connection, openSocket: carrier?.openSocket },
        visibility,
        world,
        state,
    });
    world.bindConnection(online);

    function publish() {
        const scene = readProjectedScene(world);
        if (scene.signature !== state.roomKey) {
            state.roomKey = scene.signature;
            (io.emitFrameBoundary ?? io.emit)(scene.snapshot(++epoch));
        }
        publishProjection(world, io, state, epoch);
        for (const effect of effects)
            io.emit({ type: 'fx', epoch, tick: world.clock.simTick, ...effect });
        effects.length = 0;
        return io.publish((bytes) =>
            writeRaidWorkerFrame(bytes, world, {
                epoch,
                tick: online.tick,
                confirmedTick: online.confirmedTick,
            }),
        );
    }

    function advance() {
        if (!state.running || online.connection.ended) return;
        // Keep confirmed combat and settlement running, but skip unseen rendering work.
        online.advance(performance.now(), visibility.hidden ? undefined : publish);
        if (visibility.hidden) effects.length = 0;
        flushHeld(online, state);
        retryAuthorityEdge(online, state);
        const { capture } = state;
        if (capture && online.confirmedTick >= capture.tick) {
            const checkpoint =
                online.confirmedTick === capture.tick ? online.saveConfirmed() : null;
            io.emit({
                type: 'checkpoint',
                id: capture.id,
                state: checkpoint?.simTick === capture.tick ? checkpoint : null,
            });
            state.capture = null;
        }
    }

    return bindCommands({
        io,
        online,
        visibility,
        diagnostic: init.diagnostic,
        state,
        advance,
        carrier,
    });
}

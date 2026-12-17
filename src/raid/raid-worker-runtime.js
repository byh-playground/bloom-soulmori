import { createRaidConnection } from './online-client.js';
import { createRaidHeadlessWorld } from './raid-headless-world.js';
import { writeRaidWorkerFrame } from './raid-worker-frame.js';
import { neutralRaidInput } from './raid-input.js';
import { validRaidCommand } from './simulation/participant.js';
import { readRaidResultFacts } from './settlement.js';
import { projectRaidWorkerHud } from './raid-worker-hud-state.js';
import { projectRaidBossView } from './raid-worker-boss-view.js';

function handleControls(online, state, { generation, held, edge }) {
    if (generation !== state.generation || !online.ready || state.hidden) return;
    if (!validRaidCommand(held) || held[2] !== 0) return;
    state.pendingHeld = held;
    if (flushHeld(online, state) && validRaidCommand(edge) && edge[2] !== 0) online.submit(edge);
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

function createAuthorityConnection({ io, connection, visibility, world, state, onSealReady }) {
    let finished = false;
    const { encounter } = world;
    const online = createRaidConnection({
        ...connection,
        io,
        visibility,
        onSealReady,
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
            state.pendingHeld = null;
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
            finished = false;
            state.roomKey = undefined;
        },
        onRestore: world.restore,
        onTick: world.tick,
        onCheckpoint: world.checkpoint,
        onConfirmedBoundary(boundary) {
            world.publishLoot(boundary);
            const { raid, boss } = encounter;
            if (!finished && raid.finishedAt != null && raid.finishedAt < boundary) {
                finished = true;
                online.finish();
                io.emit({
                    type: 'terminal',
                    facts: readRaidResultFacts({
                        units: world.units,
                        player: world.readLocal(),
                        raid,
                        boss,
                        loot: world.dungeon.readConfirmedLoot(),
                        depth: world.dungeon.dungeon.depth,
                    }),
                });
            }
        },
    });
    return online;
}

function setCaptureRequest(state, enabled, message) {
    if (!enabled) return;
    if (message.type === 'checkpoint') {
        state.capture = { id: message.id, tick: message.tick };
    } else {
        state.captureWindow = {
            id: message.id,
            from: message.from,
            until: performance.now() + 5000,
            limit: Number.isSafeInteger(message.limit)
                ? Math.max(1, Math.min(96, message.limit))
                : 24,
            samples: [],
        };
    }
}

function bindCommands({ io, online, visibility, diagnostic, state, advance }) {
    return {
        command(message) {
            if (online.receiveWindow(message)) return;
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
                            sealDrain: state.sealDrain,
                            authority: online.authority,
                            ...online.connection.badgeMetrics(),
                        });
                    break;
                case 'checkpoint-window':
                case 'checkpoint':
                    setCaptureRequest(state, online.ready && diagnostic, message);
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

// A single advance can settle more than one tick. Compare retained confirmed
// checkpoints rather than assuming the wall-clock pump visits every boundary.
function captureConfirmedWindow(state, online, io, now) {
    const window = state.captureWindow;
    if (!window) return;
    const tick = online.readCheckpointTick();
    const last = window.samples.at(-1)?.simTick ?? -1;
    if (tick >= window.from && tick > last && online.confirmedTick >= tick) {
        const checkpoint = online.saveConfirmed();
        if (checkpoint.simTick === tick) window.samples.push(checkpoint);
    }
    if (now < window.until && window.samples.length < window.limit) return;
    io.emit({ type: 'checkpoint-window', id: window.id, samples: window.samples });
    state.captureWindow = null;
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
    const online = createAuthorityConnection({
        io,
        connection: init.connection,
        visibility,
        world,
        state,
        onSealReady,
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

    // A confirmed batch need not sit in the worker until the periodic prediction
    // timer. Coalesce one receive turn, outside transport/journal callbacks.
    function onSealReady(receivedAt) {
        if (!state.running || state.sealWake) return;
        state.sealWake = true;
        queueMicrotask(() => {
            state.sealWake = false;
            if (!state.running || online.connection.ended) return;
            const queued = online.connection.confirmedBacklog;
            if (queued <= 0) return; // An interval advance already handled it.
            advance();
            if (init.diagnostic) {
                state.sealDrain = {
                    queued,
                    remaining: online.connection.confirmedBacklog,
                    elapsedMs: performance.now() - receivedAt,
                };
            }
        });
    }

    function advance() {
        if (!state.running || online.connection.ended) return;
        // Keep confirmed combat and settlement running, but skip unseen rendering work.
        online.advance(performance.now(), visibility.hidden ? undefined : publish);
        if (visibility.hidden) effects.length = 0;
        flushHeld(online, state);
        captureConfirmedWindow(state, online, io, performance.now());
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

    return bindCommands({ io, online, visibility, diagnostic: init.diagnostic, state, advance });
}

import { WorkerCheckpointRequest } from './worker-checkpoint-request.js';
import { RaidJournal } from './raid-journal.js';
import { WorkerAuthorityInput } from './raid-authority-edge.js';
import { WorkerRaidSocketFactory } from './relay/worker-raid-socket.js';
import { RaidConnection } from './online-client.js';
import { RaidHeadlessWorld } from './raid-headless-world.js';
import { RaidFrameCodec } from './raid-worker-frame.js';
import { ConfirmedRaidSettlement } from './settlement.js';
import { RaidHudProjection } from './raid-worker-hud-state.js';
import { RaidBossProjection } from './raid-worker-boss-view.js';

class WorkerRaidRecording {
    #io;
    #init;
    #journal;
    constructor(io, init) {
        this.#io = io;
        this.#init = init;
    }

    start(message, playerId) {
        if (this.#journal) this.#io.emit({ type: 'record-interrupted' });
        this.#journal = this.#startRecording(message, playerId);
    }

    #startRecording(message, playerId) {
        const init = this.#init;
        if (
            !init.record ||
            message.tick !== 0 ||
            message.snapshot ||
            message.group.players[0] !== playerId
        )
            return null;
        const meta = { mode: 'online', matchId: message.group.id, seed: message.seed };
        const journal = new RaidJournal({ ...init, ...meta });
        this.#io.emit({ type: 'record-start', meta });
        return journal;
    }

    rewind(tick) {
        this.#journal?.rewind(tick);
    }

    observe(commands, context, world) {
        this.#journal?.observe(context.tick, commands, context.membership, world);
    }

    confirm(boundary) {
        const record = this.#journal?.confirm(boundary);
        if (!record) return;
        this.#journal = null;
        this.#io.emit({ type: 'record-complete', record });
    }
}

class RaidWorkerProjection {
    #io;
    #epoch = 0;
    #roomKey;
    #trapKey;
    #lootRevision;
    #lootEpoch;
    #effects = [];

    constructor(io) {
        this.#io = io;
    }

    effect(kind, data) {
        this.#effects.push({ kind, data });
    }

    resetRoom() {
        this.#roomKey = undefined;
    }
    discardEffects() {
        this.#effects.length = 0;
    }

    static #snapshot(world, epoch, key) {
        const {
            dungeon: { dungeon },
            players,
            units,
        } = world;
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
    }
    #publishProjection(world, epoch) {
        const hud = RaidHudProjection.projectRaidWorkerHud(world);
        this.#io.emit({ type: 'hud', epoch, ...hud });
        const encounter = RaidBossProjection.projectRaidBossView(world);
        if (encounter) this.#io.emit({ type: 'boss-view', epoch, ...encounter });
        const trap = world.dungeon.dungeon.trapFrame();
        const trapKey = trap ? epoch + ':' + trap.key + ':' + Number(trap.live) : null;
        if (trapKey !== this.#trapKey) {
            this.#trapKey = trapKey;
            this.#io.emit({ type: 'trap', epoch, frame: trap });
        }
        const { fieldLoot } = world.dungeon;
        if (this.#lootRevision === fieldLoot.revision && this.#lootEpoch === epoch) return;
        this.#lootRevision = fieldLoot.revision;
        this.#lootEpoch = epoch;
        this.#io.emit({
            type: 'drops',
            epoch,
            revision: this.#lootRevision,
            drops: fieldLoot.drops.map(({ key, rollSeed, rarity, x, z }) => ({
                key,
                rollSeed,
                rarity,
                x,
                z,
            })),
        });
    }

    publish(world, online) {
        const io = this.#io;
        const key = world.dungeon.dungeon.roomKey;
        const signature = key + ':' + world.units.map((u) => u.id).join(',');
        if (signature !== this.#roomKey) {
            this.#roomKey = signature;
            (io.emitFrameBoundary ?? io.emit)(
                RaidWorkerProjection.#snapshot(world, ++this.#epoch, key),
            );
        }
        const epoch = this.#epoch;
        this.#publishProjection(world, epoch);
        for (const effect of this.#effects)
            io.emit({ type: 'fx', epoch, tick: world.clock.simTick, ...effect });
        this.#effects.length = 0;
        return io.publish((bytes) =>
            RaidFrameCodec.writeRaidWorkerFrame(bytes, world, {
                epoch,
                tick: online.tick,
                confirmedTick: online.confirmedTick,
            }),
        );
    }
}

export class RaidWorkerSession {
    #io;
    #diagnostic;
    #world;
    #online;
    #carrier;
    #visibility = new EventTarget();
    #input = new WorkerAuthorityInput();
    #recording;
    #projection;
    #finished = false;
    #running = false;
    #timer = null;
    #capture = null;

    constructor(io, init) {
        this.#io = io;
        this.#diagnostic = init.diagnostic;
        this.#visibility.hidden = false;
        this.#recording = new WorkerRaidRecording(io, init);
        this.#projection = new RaidWorkerProjection(io);
        this.#world = new RaidHeadlessWorld(init, {
            onFx: (kind, data) => this.#projection.effect(kind, data),
            onLoot: (data) => io.emit({ type: 'loot', data }),
        });
        this.#carrier = init.connection.useWindowCarrier
            ? new WorkerRaidSocketFactory((packet) => io.emit(packet))
            : null;
        this.#online = this.#createAuthorityConnection({
            ...init.connection,
            openSocket: this.#carrier?.openSocket,
        });
        this.#world.bindConnection(this.#online);
    }

    #createAuthorityConnection(connection) {
        const io = this.#io;
        const world = this.#world;
        return new RaidConnection({
            ...connection,
            visibility: this.#visibility,
            onWelcome: (playerId) => {
                world.welcome(playerId);
                io.emit({ type: 'seat', playerId });
            },
            onCredentials: (credentials) => io.emit({ type: 'credentials', credentials }),
            onMissedRound: () => io.emit({ type: 'missed-round' }),
            onEmote: (playerId, bytes) => io.emit({ type: 'emote', playerId, bytes }),
            onState: (status, failed) => this.#onState(status, failed),
            onStart: (message) => this.#onStart(message),
            onRestore: (snapshot) => this.#onRestore(snapshot),
            onTick: (commands, context) => this.#onTick(commands, context),
            onCheckpoint: world.checkpoint,
            onConfirmedBoundary: (boundary) => this.#onConfirmed(boundary),
        });
    }

    #onState(status, failed) {
        const generation = this.#input.resetGeneration();
        this.#io.emit({
            type: 'status',
            status,
            failed,
            ready: status === '온라인',
            generation,
        });
    }

    #cancelCapture() {
        if (!this.#capture) return;
        this.#io.emit(this.#capture.cancel());
        this.#capture = null;
    }

    #onStart(message) {
        this.#cancelCapture();
        this.#world.prime(message);
        this.#recording.start(message, this.#online.playerId);
        this.#finished = false;
        this.#projection.resetRoom();
    }

    #onRestore(snapshot) {
        this.#recording.rewind(snapshot.simTick);
        this.#world.restore(snapshot);
        this.#capture?.restore(snapshot.simTick, this.#world);
    }

    #onTick(commands, context) {
        this.#world.tick(commands, context);
        this.#capture?.observe(context.tick + 1, this.#world);
        this.#recording.observe(commands, context, this.#world);
    }

    #onConfirmed(boundary) {
        const world = this.#world;
        world.publishLoot(boundary);
        this.#recording.confirm(boundary);
        const { raid, boss } = world.encounter;
        if (!this.#finished && raid.finishedAt != null && raid.finishedAt < boundary) {
            this.#finished = true;
            this.#online.finish();
            this.#io.emit({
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
    }

    #publish = () => this.#projection.publish(this.#world, this.#online);

    #advance = () => {
        const online = this.#online;
        if (!this.#running || online.connection.ended) return;
        // Keep confirmed combat and settlement running, but skip unseen rendering work.
        online.advance(performance.now(), this.#visibility.hidden ? undefined : this.#publish);
        if (this.#visibility.hidden) this.#projection.discardEffects();
        this.#input.flushHeld(online);
        this.#input.retryAuthorityEdge(online);
        const response = this.#capture?.settle(online);
        if (response) {
            this.#io.emit(response);
            this.#capture = null;
        }
    };

    #open() {
        if (this.#running) return;
        this.#running = true;
        this.#timer = setInterval(this.#advance, 10);
        void this.#online.connect().catch((error) =>
            this.#io.emit({
                type: 'join-error',
                error: error.message,
                channel: error.channel,
            }),
        );
    }

    #changeVisibility(message) {
        const hidden = message.hidden === true;
        if (hidden === this.#visibility.hidden) return;
        this.#visibility.hidden = hidden;
        this.#input.setHidden(this.#online, hidden);
        this.#visibility.dispatchEvent(new Event('visibilitychange'));
    }

    command(message) {
        if (this.#carrier?.receive(message)) return;
        const online = this.#online;
        switch (message.type) {
            case 'open':
                this.#open();
                break;
            case 'controls':
                this.#input.handleControls(online, message);
                break;
            case 'emote':
                if (message.generation === this.#input.generation) online.sendEmote(message.bytes);
                break;
            case 'visibility':
                this.#changeVisibility(message);
                break;
            case 'suspend':
                online.suspend();
                break;
            case 'diagnostic':
                if (online.ready)
                    this.#io.emit({
                        type: 'diagnostic',
                        id: message.id,
                        tick: online.tick,
                        confirmedBacklog: online.connection.confirmedBacklog,
                        ...online.connection.badgeMetrics(),
                    });
                break;
            case 'checkpoint':
                // Explicit QA only, never part of the visual mailbox.
                if (this.#diagnostic && online.ready) {
                    this.#cancelCapture();
                    this.#capture = new WorkerCheckpointRequest(message.id, message.tick);
                }
                break;
        }
    }

    close() {
        this.#cancelCapture();
        this.#running = false;
        clearInterval(this.#timer);
        this.#online.close();
    }
}

// GameKit's simulation-host resolves this exact named ESM export.
export function createSimulationRuntime(io, init) {
    return new RaidWorkerSession(io, init);
}

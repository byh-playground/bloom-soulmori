import { createRaidHostWorkerTransport } from './raid-host-worker-transport.js';

export class RaidRecoveryJournal {
    #transport;
    #handoff;
    #frozen = false;
    #ranges = new Map();
    #reading = false;
    #context;

    constructor(context) {
        this.#context = context;
    }

    get transport() {
        return this.#transport;
    }
    get handoff() {
        return this.#handoff;
    }

    get recovering() {
        return this.#frozen || !!this.#handoff;
    }

    reset() {
        this.#transport?.close();
        this.#transport = undefined;
        this.#reading = false;
        this.#frozen = false;
        this.#handoff = undefined;
        this.#ranges.clear();
    }

    bind(assignment) {
        this.#transport = createRaidHostWorkerTransport({
            io: this.#context.io(),
            playerId: this.#context.localId(),
            send: (packet) => this.#context.control(packet),
            getReplica: () => this.#context.replica(),
            onCommitted: (record) => this.#queueRange(record),
            onFreeze: () => {
                this.#frozen = true;
                this.#context.beginHandoff();
            },
            onAuthority: (next) => {
                if (next.group.epoch !== this.#context.replica().group.epoch) {
                    this.#handoff = next;
                    this.#context.beginHandoff();
                }
            },
            onEarly: (bytes) =>
                this.#context
                    .inbox()
                    .receiveCommands(bytes, (command) =>
                        this.#context.world().receiveAcceptedCommand(command),
                    ),
            onReceipt: (receipt) => this.#context.applyReservation(receipt),
            // A lost receipt is retried with the same batch; do not tear down
            // the real raid seat just because the current writer lost its lease.
            onFault() {},
        });
        this.#transport.assign(assignment);
    }
    #queueRange(record) {
        const { group, packet } = record;
        if (
            group.id !== this.#context.replica().group.id ||
            group.epoch < this.#context.replica().group.epoch
        )
            return;
        if (packet.toTick <= this.#context.replica().sealedThrough) return;
        const cursor = Math.max(packet.fromTick, this.#context.replica().sealedThrough);
        if (this.#ranges.size >= 128 && !this.#ranges.has(cursor))
            throw Error('Raid recovery range buffer full');
        this.#ranges.set(cursor, record);
        this.#drainRanges();
    }
    #drainRanges() {
        let record = this.#ranges.get(this.#context.replica().sealedThrough);
        while (record?.group.epoch === this.#context.replica().group.epoch) {
            const { packet, group } = record;
            this.#ranges.delete(this.#context.replica().sealedThrough);
            for (const { playerId, tick } of record.admissions ?? []) {
                if (this.#context.replica().playerIndex(playerId) === undefined)
                    this.#context.replica().authorizePlayerAt(playerId, tick);
            }
            for (const { tick, type, playerId, payload } of record.controls ?? []) {
                if (tick < this.#context.replica().tick) continue;
                this.#context.schedule(
                    type === 'join'
                        ? { tick, type, playerId, meta: payload }
                        : { tick, type, playerId },
                );
            }
            this.#context.replica().receive(group.hostId, packet);
            this.#context.inbox().discardThrough(packet.toTick);
            this.#context.receiveTick(performance.now());
            record = this.#ranges.get(this.#context.replica().sealedThrough);
        }
    }
    pump() {
        if (!this.#transport || this.#reading) return;
        const handoff = this.#handoff;
        const from = this.#context.replica().sealedThrough;
        if (
            handoff &&
            this.#context.world().confirmedBoundary === handoff.nextTick &&
            this.#context.replica().tick === handoff.nextTick
        ) {
            this.#context.switchReplica(handoff);
            this.#frozen = false;
            this.#handoff = undefined;
            this.#context.rebindInput();
            this.#drainRanges();
            return;
        }
        if (handoff && from >= handoff.nextTick) return;
        // A normal trusted push is the fast path. A late join, lost frame or
        // authority transition uses the exact committed journal cursor.
        if (
            !handoff &&
            this.#context.ready() &&
            performance.now() - (this.#context.lastTickReceivedAt() ?? 0) < 250
        )
            return;
        this.#reading = true;
        const recovery = this.#transport;
        void recovery
            .read(from)
            .then((record) => {
                if (this.#transport !== recovery || this.#context.closed()) return;
                if (record.status === 'batch') {
                    this.#queueRange(record);
                    for (const range of record.following ?? []) this.#queueRange(range);
                } else if (record.status === 'checkpoint-required')
                    this.#context.requireCheckpoint();
            })
            .catch(() => {})
            .finally(() => {
                if (this.#transport === recovery) this.#reading = false;
            });
    }
}

export function canPrimeRaidReplica(replica, activation) {
    return replica.tick > activation && replica.sealedThrough - replica.tick <= 1;
}

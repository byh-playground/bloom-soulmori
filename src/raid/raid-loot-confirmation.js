// One owner keeps predicted loot out of persistent equipment until its authoritative boundary.
export class RaidLootConfirmation {
    #timeline = new Map();
    #revision = -1;
    #savedStamp = '';
    #confirmed = { receipts: [], firstRoom: false };
    #fieldLoot;
    #readPlayerId;
    #save;
    constructor({ fieldLoot, readPlayerId, save }) {
        this.#fieldLoot = fieldLoot;
        this.#readPlayerId = readPlayerId;
        this.#save = save;
    }
    readConfirmedLoot() {
        return this.#confirmed;
    }
    stageLoot(tick) {
        if (!this.#fieldLoot || this.#fieldLoot.revision === this.#revision) return;
        const id = this.#readPlayerId();
        if (id < 0) return;
        this.#revision = this.#fieldLoot.revision;
        this.#timeline.set(tick, this.#fieldLoot.forPlayer(id));
    }

    publishLoot(boundary) {
        for (const [tick, snapshot] of this.#timeline) {
            if (tick >= boundary) continue;
            this.#confirmed = snapshot;
            this.#timeline.delete(tick);
        }
        const stamp =
            this.#confirmed.receipts.map((r) => r.key).join(',') + ':' + this.#confirmed.firstRoom;
        if (
            stamp !== this.#savedStamp &&
            (this.#confirmed.receipts.length || this.#confirmed.firstRoom)
        )
            this.#save?.(this.#confirmed);
        this.#savedStamp = stamp;
    }

    resetLootHistory() {
        this.#timeline.clear();
        this.#revision = -1;
    }
    rewindLootHistory(fromTick) {
        for (const tick of this.#timeline.keys()) {
            if (tick >= fromTick) this.#timeline.delete(tick);
        }
        this.#revision = -1;
    }
}

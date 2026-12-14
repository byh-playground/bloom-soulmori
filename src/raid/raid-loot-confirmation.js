// Keep predicted loot out of persistent equipment until its authoritative boundary.
export function createRaidLootConfirmation({ fieldLoot, readPlayerId, save }) {
    const timeline = new Map();
    let revision = -1;
    let savedStamp = '';
    let confirmed = { receipts: [], firstRoom: false };

    function stageLoot(tick) {
        if (!fieldLoot || fieldLoot.revision === revision) return;
        const id = readPlayerId();
        if (id < 0) return;
        revision = fieldLoot.revision;
        timeline.set(tick, fieldLoot.forPlayer(id));
    }

    function publishLoot(boundary) {
        for (const [tick, snapshot] of timeline) {
            if (tick >= boundary) continue;
            confirmed = snapshot;
            timeline.delete(tick);
        }
        const stamp = confirmed.receipts.map((r) => r.key).join(',') + ':' + confirmed.firstRoom;
        if (stamp !== savedStamp && (confirmed.receipts.length || confirmed.firstRoom))
            save?.(confirmed);
        savedStamp = stamp;
    }

    return {
        stageLoot,
        publishLoot,
        readConfirmedLoot: () => confirmed,
        resetLootHistory() {
            timeline.clear();
            revision = -1;
        },
        rewindLootHistory(fromTick) {
            for (const tick of timeline.keys()) {
                if (tick >= fromTick) timeline.delete(tick);
            }
            revision = -1;
        },
    };
}

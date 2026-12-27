// The relay supplies commands, not game state. These hooks are the exact
// simulation operations the network session is allowed to drive.
export class RaidNetworkSimulation {
    // Compose at the point the live raid is ready; only this adapter sees the owners.
    static fromMounted({ combat, dungeon, encounter, foundation, population }) {
        return new RaidNetworkSimulation({
            restoreCheckpoint: combat.loadCheckpoint,
            restartWorld(seed) {
                foundation.reseedCampaign(seed);
                encounter.boss.reseedPattern(seed);
                dungeon.dungeon?.restart(seed);
                dungeon.fieldLoot?.reset(seed);
                dungeon.syncDungeonBoss();
            },
            releaseRetiredSouls: population.archers.releaseRetiredSouls.bind(population.archers),
            lootHistory: dungeon.lootHistory,
            applyMembership: combat.applyMembership,
            advanceTick: combat.advanceRaidTick,
            readConfirmedBacklog: () => foundation.online.connection.confirmedBacklog,
            writeReplaying(value) {
                foundation.markReplay(value);
            },
            writeAuthorityTick(value) {
                foundation.recordAuthorityTick(value);
            },
        });
    }

    #ports;
    #lootHistory;
    constructor({ lootHistory, ...ports }) {
        this.#lootHistory = lootHistory;
        this.#ports = ports;
    }
    prime(message, visualCorrections) {
        this.#ports.releaseRetiredSouls();
        visualCorrections?.resetVisualCorrections();
        if (message.snapshot) this.#ports.restoreCheckpoint(JSON.parse(message.snapshot));
        else this.#ports.restartWorld(message.seed);
        this.#lootHistory.resetLootHistory();
        this.#lootHistory.stageLoot(message.tick - 1);
    }

    restore(snapshot, visualCorrections, retireSoul) {
        this.#lootHistory.rewindLootHistory(snapshot.simTick);
        visualCorrections?.rememberRollbackPositions();
        this.#ports.writeReplaying(true);
        try {
            this.#ports.releaseRetiredSouls();
            this.#ports.restoreCheckpoint(snapshot, retireSoul);
            this.#lootHistory.stageLoot(snapshot.simTick - 1);
        } finally {
            this.#ports.writeReplaying(false);
        }
    }

    tick(commands, { tick, membership, resimulating }) {
        this.#ports.writeReplaying(resimulating || this.#ports.readConfirmedBacklog() > 6);
        this.#ports.writeAuthorityTick(tick);
        try {
            for (const event of membership) this.#ports.applyMembership(event);
            this.#ports.advanceTick(commands);
            this.#lootHistory.stageLoot(tick);
        } finally {
            this.#ports.writeReplaying(false);
            this.#ports.writeAuthorityTick(null);
        }
    }
}

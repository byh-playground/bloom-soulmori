import { RaidNetworkSimulation } from './raid-network-simulation.js';

// Compose at the point the live raid is ready; only this adapter sees the owners.
export function raidNetworkSimulationPorts({ combat, dungeon, encounter, foundation, population }) {
    return new RaidNetworkSimulation({
        restoreCheckpoint: combat.loadCheckpoint,
        restartWorld(seed) {
            foundation.campaignRng.state = seed;
            encounter.boss.patternSeed = seed;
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

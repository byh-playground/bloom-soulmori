// The relay supplies commands, not game state. These hooks are the exact
// simulation operations the network session is allowed to drive.
export function createRaidNetworkSimulation({
    restoreCheckpoint,
    restartWorld,
    releaseRetiredSouls,
    resetLootHistory,
    rewindLootHistory,
    stageLoot,
    applyMembership,
    advanceTick,
    readConfirmedBacklog,
    writeReplaying,
    writeAuthorityTick,
}) {
    function prime(message, visualCorrections) {
        releaseRetiredSouls();
        visualCorrections?.resetVisualCorrections();
        if (message.snapshot) restoreCheckpoint(JSON.parse(message.snapshot));
        else restartWorld(message.seed);
        resetLootHistory();
        stageLoot(message.tick - 1);
    }

    function restore(snapshot, visualCorrections, retireSoul) {
        rewindLootHistory(snapshot.simTick);
        visualCorrections?.rememberRollbackPositions();
        writeReplaying(true);
        try {
            releaseRetiredSouls();
            restoreCheckpoint(snapshot, retireSoul);
            stageLoot(snapshot.simTick - 1);
        } finally {
            writeReplaying(false);
        }
    }

    function tick(commands, { tick, membership, resimulating }) {
        writeReplaying(resimulating || readConfirmedBacklog() > 6);
        writeAuthorityTick(tick);
        try {
            for (const event of membership) applyMembership(event);
            advanceTick(commands);
            stageLoot(tick);
        } finally {
            writeReplaying(false);
            writeAuthorityTick(null);
        }
    }

    return { prime, restore, tick };
}

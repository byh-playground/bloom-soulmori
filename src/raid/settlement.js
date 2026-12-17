export function readRaidResultFacts({ units, player, raid, boss, loot, depth }) {
    let souls = 0;
    let activeSouls = 0;
    for (const unit of units) {
        if (!unit.isUserSoul || unit.ownerId !== player.id) continue;
        souls++;
        if (unit.hp > 0) activeSouls++;
    }
    return {
        outcome: raid.status,
        reason: raid.reason,
        personalDamage: player.participant.damage,
        damage: (1 - boss.hp / boss.maxHp) * 100,
        souls,
        activeSouls,
        revives: player.participant.revivesRemaining,
        loot,
        depth,
        phase: player.participant.phase,
    };
}

// A prediction may end the simulated battle, but cannot end or settle the online session.
export function createConfirmedRaidSettlement(commit) {
    let result = null;
    function acceptConfirmed(facts) {
        if (result || !facts || !['cleared', 'failed'].includes(facts.outcome)) return false;
        result = Object.freeze({ ...facts });
        commit(result);
        return true;
    }
    return {
        acceptConfirmed,
        get result() {
            return result;
        },
        observe(raid, confirmedBoundary, capture) {
            if (
                result ||
                raid.status === 'playing' ||
                !Number.isSafeInteger(raid.finishedAt) ||
                !Number.isSafeInteger(confirmedBoundary) ||
                raid.finishedAt >= confirmedBoundary
            ) {
                return false;
            }
            return acceptConfirmed(capture());
        },
    };
}

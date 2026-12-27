export class ConfirmedRaidSettlement {
    #result = null;
    #commit;
    constructor(commit) {
        this.#commit = commit;
    }
    static readFacts({ units, player, raid, boss, loot, depth }) {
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
    acceptConfirmed(facts) {
        if (this.#result || !facts || !['cleared', 'failed'].includes(facts.outcome)) return false;
        this.#result = Object.freeze({ ...facts });
        this.#commit(this.#result);
        return true;
    }

    get result() {
        return this.#result;
    }
    observe(raid, confirmedBoundary, capture) {
        if (
            this.#result ||
            raid.status === 'playing' ||
            !Number.isSafeInteger(raid.finishedAt) ||
            !Number.isSafeInteger(confirmedBoundary) ||
            raid.finishedAt >= confirmedBoundary
        ) {
            return false;
        }
        return this.acceptConfirmed(capture());
    }
}

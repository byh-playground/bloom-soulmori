import { SeededPRNG } from '../../vendor/gamekit/deterministic.js';
import { bossForTier } from '../boss-roster.js';
import { time, RaidCombatRules } from './rules.js';

export function primeSoloBoss(boss) {
    boss.stateTimer = time.start(550);
}

// Identical state and seed in the browser fallback and in a simulation worker.
export function createRaidAuthorityState({ launchSeed, dungeonTier }) {
    const encounter = bossForTier(dungeonTier);
    const { form } = encounter;
    const twins = form === 'twins';
    return {
        campaignRng: new SeededPRNG(launchSeed),
        COMBAT: RaidCombatRules.createCombatRules(dungeonTier),
        encounter,
        form,
        twins,
        charge: twins || form === 'boar',
        wave: form === 'toad' || form === 'storm',
        restoring: false,
        replayingRaid: false,
        authorityTick: null,
    };
}

export function createRaidTerminalState({
    raid,
    online,
    readAuthorityTick,
    onFinished,
    onOfflineFinish,
}) {
    return function finishRaid(status, reason = null) {
        if (raid.status !== 'playing') return;
        raid.status = status;
        raid.reason = reason;
        onFinished();
        if (online) {
            // A speculative outcome may roll back. External settlement waits for its seal.
            raid.finishedAt = readAuthorityTick();
        } else onOfflineFinish(reason);
    };
}

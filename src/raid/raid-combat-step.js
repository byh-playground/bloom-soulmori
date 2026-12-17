import { DT } from './simulation/rules.js';
import { createRaidAuthorityStep } from './simulation/raid-tick.js';

export function createRaidCombatStep(options) {
    const advanceAuthority = createRaidAuthorityStep(options);
    const {
        raid,
        onlineConfig,
        advanceTerminalPresentation,
        isReplaying,
        advanceEffects,
        updatePresentation,
        updateRaidHud,
    } = options;
    return function simulateRaidTick(commands) {
        if (raid.status !== 'playing') {
            if (!onlineConfig) advanceTerminalPresentation();
            return;
        }
        if (!advanceAuthority(commands) || isReplaying()) return;
        advanceEffects(DT);
        updatePresentation(DT);
        updateRaidHud(true);
    };
}

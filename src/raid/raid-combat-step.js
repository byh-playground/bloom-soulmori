import { DT } from './simulation/rules.js';
import { RaidAuthorityStep } from './simulation/raid-tick.js';

export class RaidCombatStep {
    #authority;
    #view;
    constructor(options) {
        this.#authority = new RaidAuthorityStep(options);
        this.#view = options;
    }
    advance(commands) {
        const {
            raid,
            onlineConfig,
            advanceTerminalPresentation,
            isReplaying,
            advanceEffects,
            updatePresentation,
            updateRaidHud,
        } = this.#view;
        if (raid.status !== 'playing') {
            if (!onlineConfig) advanceTerminalPresentation();
            return;
        }
        if (!this.#authority.advance(commands) || isReplaying()) return;
        advanceEffects(DT);
        updatePresentation(DT);
        updateRaidHud(true);
    }
}

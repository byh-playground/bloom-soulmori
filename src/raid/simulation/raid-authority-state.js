import { SeededPRNG } from '../../vendor/gamekit/deterministic.js';
import { BossRoster } from '../boss-roster.js';
import { RaidCombatRules } from './rules.js';

// Browser and Worker use the same authority and PRNG. Presentation attaches only its own ports.
export class RaidAuthorityState {
    #online = null;
    #onlineReady = false;
    #restoring = false;
    #replayingRaid = false;
    #authorityTick = null;
    constructor({ launchSeed, dungeonTier }) {
        this.campaignRng = new SeededPRNG(launchSeed);
        this.COMBAT = RaidCombatRules.createCombatRules(dungeonTier);
        this.encounter = BossRoster.forTier(dungeonTier);
        this.form = this.encounter.form;
        this.twins = this.form === 'twins';
        this.charge = this.twins || this.form === 'boar';
        this.wave = this.form === 'toad' || this.form === 'storm';
    }
    reseedCampaign(seed) {
        this.campaignRng.state = seed;
    }
    get online() {
        return this.#online;
    }
    bindConnection(connection) {
        this.#online = connection;
    }
    get onlineReady() {
        return this.#onlineReady;
    }
    markReady(ready) {
        this.#onlineReady = ready;
    }
    get restoring() {
        return this.#restoring;
    }
    markRestoring(value) {
        this.#restoring = value;
    }
    get replayingRaid() {
        return this.#replayingRaid;
    }
    markReplay(value) {
        this.#replayingRaid = value;
    }
    get authorityTick() {
        return this.#authorityTick;
    }
    recordAuthorityTick(tick) {
        this.#authorityTick = tick;
    }
}

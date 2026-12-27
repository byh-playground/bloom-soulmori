import { RaidInputCodec } from '../raid-input.js';
import { RAID_COMMAND_BYTES, RAID_EDGE } from '../network-settings.js';
import { DUNGEON, time } from './rules.js';
import { ArcherLooks } from '../../progression/looks.js';

// One integer unit per tick of decay, ten per tick of assistance at 30 TPS.
const fullRescue = time.ceilTicks(DUNGEON.rescueDecayMs);
const rescueStep = fullRescue / time.ceilTicks(DUNGEON.rescueMs);

// Player-specific deterministic state. The scene owns the body and its visual objects;
// the participant owns its equipment snapshot, life cycle and held input.
export class RaidParticipant {
    #phase = 'alive';
    #revivesRemaining = DUNGEON.maxRevives;
    #deaths = 0;
    #rescueTicks = 0;
    #damage = 0;
    #x = 128;
    #y = 128;
    #profile;

    constructor(profile) {
        this.#profile = Object.freeze({ ...profile, look: ArcherLooks.normalize(profile.look) });
    }
    get profile() {
        return this.#profile;
    }
    get phase() {
        return this.#phase;
    }
    get revivesRemaining() {
        return this.#revivesRemaining;
    }
    get rescueProgress() {
        return this.#rescueTicks / fullRescue;
    }
    get deaths() {
        return this.#deaths;
    }
    get damage() {
        return this.#damage;
    }
    contribute(damage) {
        if (Number.isFinite(damage) && damage > 0) this.#damage += damage;
    }
    get moveX() {
        return (this.#x - 128) / 127;
    }
    get moveY() {
        return (this.#y - 128) / 127;
    }

    snapshot() {
        return {
            profile: { ...this.#profile },
            phase: this.#phase,
            revives: this.#revivesRemaining,
            deaths: this.#deaths,
            rescueTicks: this.#rescueTicks,
            damage: this.#damage,
            x: this.#x,
            y: this.#y,
        };
    }
    static restore(state) {
        if (
            !state ||
            !['alive', 'reviving', 'eliminated'].includes(state.phase) ||
            !Number.isInteger(state.revives) ||
            state.revives < 0 ||
            state.revives > DUNGEON.maxRevives ||
            !Number.isSafeInteger(state.deaths) ||
            state.deaths < 0 ||
            !Number.isInteger(state.rescueTicks) ||
            state.rescueTicks < 0 ||
            state.rescueTicks > fullRescue ||
            (state.phase !== 'eliminated' && state.rescueTicks !== 0) ||
            (state.phase === 'eliminated' && state.revives !== 0) ||
            ![state.x, state.y].every((axis) => Number.isInteger(axis) && axis >= 1 && axis <= 255)
        ) {
            throw Error('잘못된 참가자 상태');
        }
        const participant = new RaidParticipant(state.profile);
        participant.#phase = state.phase;
        participant.#revivesRemaining = state.revives;
        participant.#deaths = state.deaths;
        participant.#rescueTicks = state.rescueTicks;
        if (!Number.isFinite(state.damage) || state.damage < 0) throw Error('잘못된 기여도');
        participant.#damage = state.damage;
        participant.#x = state.x;
        participant.#y = state.y;
        return participant;
    }
    neutralize() {
        this.#x = this.#y = 128;
    }

    // Held and edge commands are applied in the host's confirmed sequence.
    // Dash does not overwrite the preceding held direction.
    applyInput(payload) {
        if (
            !(payload instanceof Uint8Array) ||
            payload.length !== 3 ||
            payload[0] === 0 ||
            payload[1] === 0 ||
            payload[2] > RAID_EDGE.resonance
        ) {
            throw Error('잘못된 레이드 입력');
        }
        if (this.#phase === 'eliminated') return false;
        if (payload[2]) {
            if (payload[0] !== 128 || payload[1] !== 128) throw Error('잘못된 대시 명령');
            return this.#phase === 'alive';
        }
        this.#x = payload[0];
        this.#y = payload[1];
        return false;
    }
    loseLife() {
        if (this.#phase !== 'alive') throw Error('전사할 수 없는 상태');
        this.#deaths++;
        if (this.#revivesRemaining > 0) {
            this.#revivesRemaining--;
            this.#phase = 'reviving';
            return true;
        }
        this.#phase = 'eliminated';
        this.#x = this.#y = 128;
        return false;
    }
    advanceRescue(assisted) {
        if (this.#phase !== 'eliminated') return false;
        this.#rescueTicks = assisted
            ? Math.min(fullRescue, this.#rescueTicks + rescueStep)
            : Math.max(0, this.#rescueTicks - 1);
        return this.#rescueTicks === fullRescue;
    }
    revive() {
        if (
            this.#phase !== 'reviving' &&
            !(this.#phase === 'eliminated' && this.#rescueTicks === fullRescue)
        )
            return false;
        if (this.#phase === 'eliminated') this.#revivesRemaining = DUNGEON.maxRevives;
        this.#rescueTicks = 0;
        this.#phase = 'alive';
        return true;
    }
}

export class RaidCommandBatch {
    #players;
    #onDash;
    #onResonance;
    constructor(players, onDash, onResonance) {
        this.#players = players;
        this.#onDash = onDash;
        this.#onResonance = onResonance;
    }
    static valid(payload) {
        return (
            payload instanceof Uint8Array &&
            payload.length === RAID_COMMAND_BYTES &&
            payload[0] &&
            payload[1] &&
            payload[2] <= RAID_EDGE.resonance &&
            (!payload[2] || (payload[0] === 128 && payload[1] === 128))
        );
    }

    // Independent pointer events can be sealed in either order in the same tick.
    static #followingDirection(commands, start, playerId) {
        for (let index = start; index < commands.length; index++) {
            const { playerId: nextPlayer, payload } = commands[index];
            if (
                nextPlayer === playerId &&
                RaidCommandBatch.valid(payload) &&
                !payload[2] &&
                RaidInputCodec.isMoving(payload)
            )
                return payload;
        }
        return null;
    }

    apply(commands) {
        const players = this.#players,
            onDash = this.#onDash,
            onResonance = this.#onResonance;
        for (let index = 0; index < commands.length; index++) {
            const { playerId, payload } = commands[index];
            const body = players.get(playerId);
            if (!body || body.offline || !RaidCommandBatch.valid(payload)) continue;
            if (!body.participant.applyInput(payload)) continue;
            if (payload[2] !== RAID_EDGE.resonance) {
                onDash(body);
                continue;
            }
            const direction = RaidCommandBatch.#followingDirection(commands, index + 1, playerId);
            if (direction || body.participant.moveX || body.participant.moveY)
                onDash(body, direction);
            else onResonance?.(body);
        }
    }

    static exhausted(players) {
        return (
            players.size > 0 &&
            [...players.values()].every((body) => body.participant.phase === 'eliminated')
        );
    }
}

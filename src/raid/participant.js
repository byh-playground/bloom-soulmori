import { DUNGEON } from './rules.js';
import { normalizeLook } from '../progression/looks.js';

// Player-specific deterministic state. The scene owns the body and its visual objects;
// the participant owns its equipment snapshot, life cycle and held input.
export class RaidParticipant {
    #phase = 'alive';
    #revivesRemaining = DUNGEON.maxRevives;
    #deaths = 0;
    #damage = 0;
    #x = 128;
    #y = 128;
    #profile;

    constructor(profile) {
        this.#profile = Object.freeze({ ...profile, look: normalizeLook(profile.look) });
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
            !Number.isInteger(state.deaths) ||
            state.deaths < 0 ||
            state.deaths > DUNGEON.maxRevives + 1 ||
            ![state.x, state.y].every((axis) => Number.isInteger(axis) && axis >= 1 && axis <= 255)
        ) {
            throw Error('잘못된 참가자 상태');
        }
        const participant = new RaidParticipant(state.profile);
        participant.#phase = state.phase;
        participant.#revivesRemaining = state.revives;
        participant.#deaths = state.deaths;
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
            payload[2] > 1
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
    revive() {
        if (this.#phase !== 'reviving') return false;
        this.#phase = 'alive';
        return true;
    }
}

export function applyRaidCommands(players, commands, onDash) {
    for (const { playerId, payload } of commands) {
        const body = players.get(playerId);
        if (!body || body.offline) continue;
        if (
            !(payload instanceof Uint8Array) ||
            payload.length !== 3 ||
            !payload[0] ||
            !payload[1] ||
            payload[2] > 1 ||
            (payload[2] && (payload[0] !== 128 || payload[1] !== 128))
        )
            continue;
        if (body.participant.applyInput(payload)) onDash(body);
    }
}

export function raidExhausted(players) {
    return (
        players.size > 0 &&
        [...players.values()].every((body) => body.participant.phase === 'eliminated')
    );
}

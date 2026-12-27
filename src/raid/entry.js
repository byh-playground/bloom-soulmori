import {
    createHttpMultiplayerProbe,
    createMultiplayerAvailability,
} from '../vendor/gamekit/transport.js';

import { RAID_COMPATIBILITY, RAID_VERSION_MISMATCH } from './network-settings.js';

const connectionUnavailable = '온라인 레이드에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.';

export class RaidJoinError extends Error {}
export class RaidSessionInvalidError extends RaidJoinError {
    constructor(message, channel) {
        super(message);
        this.channel = channel;
    }
}

export class RaidSessionStore {
    #storage;
    constructor(storage = () => globalThis.sessionStorage) {
        this.#storage = storage;
    }
    static key(runId) {
        return 'soulmori-raid-session:' + runId;
    }

    load(run, healthUrl) {
        const session = this.#read(run, healthUrl);
        if (
            run.privateChannel &&
            (run.version !== RAID_COMPATIBILITY.version ||
                session?.channel !== run.privateChannel ||
                !session.ticket)
        )
            throw new RaidJoinError(
                '기존 파티 채널에 다시 연결할 수 없어요. 도전을 종료한 뒤 새로 시작해 주세요.',
            );
        return session;
    }
    #read(run, healthUrl) {
        try {
            const session = JSON.parse(this.#storage().getItem(RaidSessionStore.key(run.id)));
            if (
                session?.version === RAID_COMPATIBILITY.version &&
                session.tier === run.tier &&
                session.healthUrl === healthUrl &&
                typeof session.channel === 'string' &&
                session.channel.length
            ) {
                const { channel, ticket } = session;
                return { channel, ticket: typeof ticket === 'string' && ticket ? ticket : null };
            }
        } catch {
            // Corrupt or unavailable session storage cannot supply a seat.
        }
        return null;
    }

    store(run, healthUrl, credentials) {
        try {
            this.#storage().setItem(
                RaidSessionStore.key(run.id),
                JSON.stringify({
                    ...credentials,
                    version: RAID_COMPATIBILITY.version,
                    tier: run.tier,
                    healthUrl,
                }),
            );
        } catch {
            // The current connection can still be played without browser session storage.
        }
    }

    remove(runId) {
        try {
            this.#storage().removeItem(RaidSessionStore.key(runId));
        } catch {
            // Session storage may be unavailable.
        }
    }
}
export const raidSessions = new RaidSessionStore();
export class RaidEntryProbe {
    #availability;
    static check(options) {
        return new RaidEntryProbe().resolve(options);
    }
    // Only a missing or unavailable server allows local play. A compatible live server
    // must be used; incompatible versions require a matching deployment.
    async resolve({ healthUrl, fetchImpl, requireOnline = false } = {}) {
        if (!healthUrl) {
            if (requireOnline) throw new RaidJoinError(connectionUnavailable);
            return { mode: 'local', reason: 'unconfigured' };
        }
        this.#availability = createMultiplayerAvailability({
            ...RAID_COMPATIBILITY,
            probe: createHttpMultiplayerProbe({ url: healthUrl, fetchImpl }),
        });
        try {
            const { status, canJoin } = await this.#availability.check();
            if (canJoin) return { mode: 'online' };
            if (status === 'unavailable' && !requireOnline)
                return { mode: 'local', reason: status };
            if (status === 'incompatible') throw new RaidJoinError(RAID_VERSION_MISMATCH);
            throw new RaidJoinError(connectionUnavailable);
        } finally {
            this.#availability.close();
        }
    }
}

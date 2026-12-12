import {
    createHttpMultiplayerProbe,
    createMultiplayerAvailability,
} from '../vendor/gamekit/transport.js';

import { RAID_COMPATIBILITY, RAID_VERSION_MISMATCH } from './network-settings.js';

// The renderer can boot successfully even when a saved online session cannot rejoin.
export class RaidJoinError extends Error {}

// Only a missing or unavailable server allows local play. A compatible live server
// must be used; incompatible versions require a matching deployment.
export async function resolveRaidEntry({ healthUrl, fetchImpl } = {}) {
    if (!healthUrl) return { mode: 'local', reason: 'unconfigured' };
    const availability = createMultiplayerAvailability({
        ...RAID_COMPATIBILITY,
        probe: createHttpMultiplayerProbe({ url: healthUrl, fetchImpl }),
    });
    try {
        const { status, canJoin } = await availability.check();
        if (canJoin) return { mode: 'online' };
        if (status === 'unavailable') return { mode: 'local', reason: status };
        if (status === 'incompatible') throw Error(RAID_VERSION_MISMATCH);
        throw Error('서버 상태를 확인하지 못했습니다. 다시 시도해 주세요.');
    } finally {
        availability.close();
    }
}

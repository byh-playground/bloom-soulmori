import {
    createHttpMultiplayerProbe,
    createMultiplayerAvailability,
} from '../vendor/gamekit/transport.js';

import { RAID_NETWORK_SETTINGS } from './network-settings.js';

export const RAID_PROTOCOL = RAID_NETWORK_SETTINGS.protocol;

// Only a missing or unavailable server allows local play. A compatible live server
// must be used; protocol mismatch is not an offline fallback.
export async function resolveRaidEntry({ healthUrl, fetchImpl } = {}) {
    if (!healthUrl) return { mode: 'local', reason: 'unconfigured' };
    const availability = createMultiplayerAvailability({
        protocol: RAID_PROTOCOL,
        probe: createHttpMultiplayerProbe({ url: healthUrl, fetchImpl }),
    });
    try {
        const { status, canJoin } = await availability.check();
        if (canJoin) return { mode: 'online' };
        if (status === 'unavailable') return { mode: 'local', reason: status };
        if (status === 'incompatible') throw Error('게임 버전이 다릅니다. 새로고침해 주세요.');
        throw Error('서버 상태를 확인하지 못했습니다. 다시 시도해 주세요.');
    } finally {
        availability.close();
    }
}

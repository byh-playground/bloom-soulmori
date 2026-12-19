import { joinCommunity, wantsCommunity } from '../vendor/community/bridge.js';
import { localStorageAdapter } from '../vendor/gamekit/save.js';

const prefix = 'bloom:soulmori:community-practice:';

export async function openCommunitySession() {
    if (!wantsCommunity()) return null;
    const connection = await joinCommunity();
    const store = globalThis.sessionStorage;
    if (store.getItem(prefix + 'launch') !== connection.launchId) {
        store.removeItem(prefix + 'progress');
        store.setItem(prefix + 'launch', connection.launchId);
    }
    const adapter = localStorageAdapter({ prefix, storage: store });
    // Each top-level tab has its own sessionStorage; don't broadcast fake conflicts to other tabs.
    return { ...connection, adapter: { ...adapter, channelName: null } };
}

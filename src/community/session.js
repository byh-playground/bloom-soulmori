import { joinCommunity, wantsCommunity } from '../vendor/community/bridge.js';

export const communityActions = [
    { id: 'help', surface: 'panel' },
    { id: 'equipment', surface: 'panel' },
    { id: 'showcase', surface: 'panel' },
    { id: 'solo', surface: 'game', mode: 'local' },
    { id: 'multi', surface: 'game', mode: 'online' },
];

export async function openCommunitySession() {
    if (!wantsCommunity()) return null;
    const connection = await joinCommunity({ actions: communityActions });
    const entry = communityActions.find(({ id }) => id === connection.action);
    return { ...connection, mode: entry.mode ?? null };
}

import { joinCommunity, wantsCommunity } from '../vendor/community/bridge.js';

export const communityActions = [
    { id: 'equipment', surface: 'panel' },
    { id: 'showcase', surface: 'panel' },
    { id: 'solo', surface: 'game', mode: 'local' },
    { id: 'multi', surface: 'game', mode: 'online', party: true },
];

function prepare() {
    if (!import.meta.resolve) return;
    const entry = document.querySelector('meta[name="soulmori-raid-module"]').content;
    const link = document.createElement('link');
    link.rel = 'modulepreload';
    link.href = import.meta.resolve(new URL(entry, document.baseURI).href);
    document.head.append(link);
}

// Panels reuse this document. Only a game activation releases the one-shot
// raid bootstrap; the host replaces that document when the game returns.
export function openCommunitySession(openPanel) {
    if (!wantsCommunity()) return null;
    return new Promise((startGame) => {
        joinCommunity({
            actions: communityActions,
            prepare,
            async activate(connection) {
                if (connection.surface === 'panel') return openPanel(connection);
                const { mode } = communityActions.find(({ id }) => id === connection.action);
                if (connection.party && (mode !== 'online' || location.hash)) {
                    await connection.requestReturn();
                    return;
                }
                startGame({ ...connection, mode });
            },
        });
    });
}

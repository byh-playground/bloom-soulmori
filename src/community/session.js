import { joinCommunity, wantsCommunity } from '../vendor/community/bridge.js';

export const communityActions = [
    { id: 'equipment', surface: 'panel' },
    { id: 'solo', surface: 'game', mode: 'local' },
    { id: 'multi', surface: 'game', mode: 'online', party: true },
];

// Panels reuse this document. Only a game activation releases the one-shot
// raid bootstrap; the host replaces that document when the game returns.
export class CommunitySession {
    #openPanel;
    #startGame;
    constructor(openPanel) {
        this.#openPanel = openPanel;
    }
    open() {
        if (!wantsCommunity()) return null;
        return new Promise((startGame) => {
            this.#startGame = startGame;
            joinCommunity({
                actions: communityActions,
                // Same SDK showcase flow as every other game: the demo preloads
                // on room entry and the pad reveals it instantly.
                showcase: {
                    src: './?preview=1&clean=1&guide=1&tier=1&look=feather',
                    poster: './src/assets/raid-entry.webp',
                    title: { ko: '소울모리 · 보스전 시연', en: 'Soulmori · Boss raid demo' },
                    tips: [
                        {
                            ko: '이동과 대시로 보스의 공격을 피하세요. 적을 활 사거리 안에 두면 궁수가 자동으로 활을 쏴요.',
                            en: 'Dodge boss attacks by moving and dashing. Your archer fires automatically in range.',
                        },
                        {
                            ko: '쓰러진 자리에 영혼 궁수가 남아 함께 쏘고, 쓰러진 영혼은 다가가서 회수하세요.',
                            en: 'A soul archer remains where you fall and keeps firing. Walk over fallen souls to recover them.',
                        },
                    ],
                },
                activate: this.#activate.bind(this),
            });
        });
    }

    async #activate(connection) {
        if (connection.surface === 'panel') return this.#openPanel(connection);
        const { mode } = communityActions.find(({ id }) => id === connection.action);
        if (connection.party && (mode !== 'online' || location.hash)) {
            await connection.requestReturn();
            return;
        }
        this.#startGame({ ...connection, mode });
    }
}
export function openCommunitySession(openPanel) {
    return new CommunitySession(openPanel).open();
}

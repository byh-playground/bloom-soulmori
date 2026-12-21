import { joinCommunity, wantsCommunity } from '../vendor/community/bridge.js';

export async function openCommunitySession() {
    if (!wantsCommunity()) return null;
    const connection = await joinCommunity();
    const { action, surface } = connection;
    const mode = action === 'solo' ? 'local' : action === 'multi' ? 'online' : null;
    if (surface === 'game' && mode) return { ...connection, mode };
    if (surface === 'panel' && ['equipment', 'help', 'showcase'].includes(action))
        return { ...connection, mode: null };
    throw Error('지원하지 않는 마을 입장 요청입니다.');
}

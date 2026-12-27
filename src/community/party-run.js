import { RaidTransportRoute } from '../raid/relay/raid-transport-route.js';
import { openParty } from '../vendor/community/community.generated.js';
import { RAID_COMPATIBILITY } from '../raid/network-settings.js';
import { ProgressionProfile } from '../progression/model.js';
import { RaidJoinError } from '../raid/entry.js';

// A group launch must not consume an unfinished attempt or write a new one
// while its peer may still disconnect or fail to load.
export async function preparePartyRun({ community, healthUrl, profile, mutate }) {
    if (profile.run) throw new RaidJoinError('진행 중인 도전이 있어요.');
    if (!healthUrl || typeof globalThis.RTCPeerConnection !== 'function')
        throw new RaidJoinError('파티 레이드에 연결할 수 없어요.');
    const controller = new AbortController();
    const signal = AbortSignal.any([community.signal, controller.signal]);
    const maxTier = ProgressionProfile.getStageProgress(profile).nextTier;
    const rendezvous = await openParty({
        ...RAID_COMPATIBILITY,
        healthUrl,
        party: community.party,
        meta: maxTier,
        signal,
        onAbort: (error) => controller.abort(error),
    });
    try {
        signal.throwIfAborted();
        const tier = rendezvous.negotiated;
        if (!Number.isInteger(tier) || tier < 1 || tier > maxTier)
            throw new RaidJoinError('파티의 도전 단계를 확인하지 못했어요.');
        const run = new ProgressionProfile(structuredClone(profile)).beginProgressionRun(
            tier,
            'online',
        );
        return {
            run,
            signal,
            async reserve() {
                const seat = await rendezvous.reserve();
                if (!RaidTransportRoute.isPrivateRaidChannel(seat.channel, run.tier))
                    throw new RaidJoinError('파티 전용 채널을 확인하지 못했어요.');
                run.privateChannel = seat.channel;
                return seat;
            },
            abort: (error) => controller.abort(error),
            async commit() {
                signal.throwIfAborted();
                await rendezvous.admitted();
                signal.throwIfAborted();
                await mutate((data) => {
                    signal.throwIfAborted();
                    if (data.run || data.nextRun !== profile.nextRun || data.seed !== profile.seed)
                        throw new RaidJoinError('도전 기록이 변경됐어요.');
                    return new ProgressionProfile(data).beginProgressionRun(run.tier, 'online', {
                        privateChannel: run.privateChannel,
                    });
                });
            },
            close: () => rendezvous.close(),
        };
    } catch (error) {
        rendezvous.close();
        throw error;
    }
}

import { RaidJoinError, RaidEntryProbe, raidSessions } from './entry.js';
import { ProgressionProfile } from '../progression/model.js';
import { setEntryFeedback } from '../ui/raid-entry-screen.js';

// One app entry owns its pending probe and its ordered loot writes.
class RaidSessionActions {
    #ctx;
    #lootWrites = Promise.resolve();

    constructor(ctx) {
        this.#ctx = ctx;
    }

    async #prepareNewRaid(tier, previousRun, previousChannel) {
        const ctx = this.#ctx;
        if (previousRun?.privateChannel)
            throw new RaidJoinError('진행 중인 파티 도전을 먼저 종료해 주세요.');
        const from = ctx.routeNow();
        const request = ctx.pendingEntry;
        const { mode } =
            ctx.entryMode === 'local'
                ? { mode: 'local' }
                : await RaidEntryProbe.check({
                      healthUrl: ctx.healthUrl,
                      requireOnline: ctx.entryMode === 'online' || previousRun?.mode === 'online',
                  });
        if (ctx.routeNow() !== from || ctx.pendingEntry !== request) return null;
        // Resume an unfinished local attempt only while no shared raid is available.
        if (mode === 'local' && previousRun?.mode === 'local' && previousRun.tier === tier)
            return previousRun;
        const run = await ctx.mutate((p) =>
            new ProgressionProfile(p).beginProgressionRun(tier, mode, {
                id: previousRun?.id,
                channel: previousChannel,
            }),
        );
        if (previousRun?.mode === 'online') raidSessions.remove(previousRun.id);
        return run;
    }

    async replaceActiveOnlineRun(previousChannel) {
        const ctx = this.#ctx;
        ctx.loadingEl.textContent = '레이드에 연결하는 중…';
        const run = await this.#prepareNewRaid(ctx.activeRun.tier, ctx.activeRun, previousChannel);
        if (run) ctx.routeTo('/raid/' + run.id, true);
    }

    #finishEntry(request, usesInlineStatus, hadDemo) {
        const ctx = this.#ctx;
        if (ctx.pendingEntry !== request) return;
        ctx.pendingEntry = null;
        if (usesInlineStatus) setEntryFeedback(ctx.shellContent, false);
        else ctx.shellStatus.hidden = true;
        if (hadDemo && ctx.routeNow() === '/') ctx.syncDemo();
    }

    #resumeCommunityRun(previousRun) {
        const ctx = this.#ctx;
        // A room pad chooses a mode, never a replacement for a pending run.
        if (!ctx.entryMode || !previousRun) return false;
        if (ctx.entryMode !== (previousRun.mode ?? 'local')) {
            const pad = previousRun.mode === 'online' ? '멀티 플레이' : '싱글 플레이';
            throw new RaidJoinError(
                '진행 중인 도전이 있어요. ' + pad + ' 장판에서 이어서 플레이해 주세요.',
            );
        }
        return true;
    }

    async startAttempt(tier) {
        const ctx = this.#ctx;
        if (ctx.pendingEntry) return;
        const direct = ctx.entryMode && ctx.appMode === 'menu' && ctx.routeNow() === '/';
        const request = Symbol('raid-entry');
        ctx.pendingEntry = request;
        const hadDemo = ctx.hasDemo;
        // Keep the static hero, but avoid rendering a second arena during entry.
        if (hadDemo) ctx.syncDemo();
        const usesInlineStatus = ctx.appMode === 'menu' && setEntryFeedback(ctx.shellContent, true);
        if (!usesInlineStatus) ctx.showStatus('레이드에 연결하는 중…', true);
        try {
            const previousRun = ctx.current().run;
            if (this.#resumeCommunityRun(previousRun) || previousRun?.privateChannel) {
                if (direct) return previousRun;
                ctx.routeTo('/raid/' + previousRun.id, true);
                return;
            }
            const targetTier = tier ?? ProgressionProfile.getStageProgress(ctx.current()).nextTier;
            const run =
                previousRun?.tier === targetTier && previousRun.mode === 'online'
                    ? previousRun
                    : await this.#prepareNewRaid(targetTier, previousRun);
            if (!run || ctx.pendingEntry !== request) return;
            if (direct) return run;
            ctx.routeTo('/raid/' + run.id, Boolean(ctx.entryMode) || ctx.appMode === 'raid');
        } catch (error) {
            if (ctx.pendingEntry === request) throw error;
        } finally {
            this.#finishEntry(request, usesInlineStatus, hadDemo);
        }
    }

    async abandonDisconnectedRaid() {
        const ctx = this.#ctx;
        if (ctx.activeRun?.mode !== 'online') return;
        await this.completeProductRaid('abandoned', {});
        ctx.routeTo('/', true);
    }

    saveFieldLoot(details) {
        const ctx = this.#ctx;
        if (!ctx.activeRun) return;
        const write = this.#lootWrites.then(() => {
            if (ctx.changedElsewhere) return;
            return ctx.updateSave((p) => {
                if (!new ProgressionProfile(p).collectFieldLoot(ctx.activeRun.id, details))
                    return false;
            });
        });
        this.#lootWrites = write.catch((error) => {
            if (error.kind === 'conflict') ctx.noteConflict();
        });
    }

    async completeProductRaid(status, details) {
        const ctx = this.#ctx;
        if (!ctx.activeRun) return null;
        await this.#lootWrites;
        if (ctx.changedElsewhere)
            throw Error('다른 탭에서 저장이 변경되어 보상을 확정할 수 없습니다.');
        let result;
        try {
            await ctx.updateSave((p) => {
                result = new ProgressionProfile(p).settleRun(ctx.activeRun.id, status, details);
                if (!result) return false;
            });
        } catch (error) {
            if (error.kind === 'conflict') ctx.noteConflict();
            throw error;
        }
        if (!result && ctx.current().lastResult?.id === ctx.activeRun.id)
            return ctx.current().lastResult;
        if (!result) throw Error('이미 종료된 도전입니다.');
        if (ctx.activeRun.mode === 'online') raidSessions.remove(ctx.activeRun.id);
        return result;
    }
}

export function createRaidSessionActions(ctx) {
    const session = new RaidSessionActions(ctx);
    return {
        startAttempt: (tier) => session.startAttempt(tier),
        replaceActiveOnlineRun: (channel) => session.replaceActiveOnlineRun(channel),
        abandonDisconnectedRaid: () => session.abandonDisconnectedRaid(),
        saveFieldLoot: (details) => session.saveFieldLoot(details),
        completeProductRaid: (status, details) => session.completeProductRaid(status, details),
    };
}

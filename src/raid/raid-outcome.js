import { resultDelay } from './death-presentation.js';
import { ConfirmedRaidSettlement } from './settlement.js';
import { time } from './simulation/rules.js';
import { createRaidTerminalState } from './simulation/raid-authority-state.js';
import { BOSS_DEPTH } from '../dungeon/simulation/route.js';

function settlementFacts({ units, readPlayer, raid, boss, fieldLoot, dungeon }) {
    const player = readPlayer();
    return ConfirmedRaidSettlement.readFacts({
        units: units(),
        player,
        raid,
        boss,
        loot: fieldLoot?.forPlayer(player.id),
        depth: dungeon?.depth,
    });
}
function presentRaidResult(
    {
        destroyEmotes,
        cue,
        finalize,
        finale,
        settings,
        settingsToggle,
        resetInputs,
        exitRaid,
        dungeonTier,
        updateRaidHud,
    },
    facts,
) {
    destroyEmotes();
    if (facts.outcome === 'cleared') cue('clear');
    else {
        // Online endings start only after the authoritative boundary is sealed.
        finalize();
        finale.dataset.ending = facts.reason;
        document.body.classList.add('raid-ending');
        document.querySelectorAll('.comic-pop').forEach((node) => node.remove());
        cue(facts.reason === 'timeout' ? 'timeout' : 'wipe');
    }
    settings.hidePopover();
    settingsToggle.hidden = true;
    resetInputs();
    exitRaid.hidden = true;
    document.getElementById('hud').inert = true;
    document.getElementById('raid-result').dataset.outcome = facts.outcome;
    document.getElementById('raid-result-stage').textContent =
        facts.depth != null
            ? `${dungeonTier}단계 · ${facts.depth}/${BOSS_DEPTH}방`
            : `천공섬 · ${dungeonTier}단계`;
    document.getElementById('raid-result-title').textContent =
        facts.outcome === 'cleared'
            ? '던전 정복!'
            : facts.reason === 'timeout'
              ? '시간 초과'
              : '전원 탈락';
    document.getElementById('raid-result-detail').textContent =
        `나와 영혼의 피해 ${facts.personalDamage.toLocaleString('ko-KR', { maximumFractionDigits: 0 })} · 보스 체력 감소 ${Math.round(facts.damage)}%\n영혼 전력 ${facts.activeSouls} / ${facts.souls} · 남은 부활 ${facts.revives}회`;
    updateRaidHud();
}

function createFinishRaid(options, readFacts, persistRaidReward) {
    const { raid, telegraph, sweepWind, onlineConfig, readAuthorityTick, activeRun, isRestoring } =
        options;
    return createRaidTerminalState({
        raid,
        online: Boolean(onlineConfig),
        readAuthorityTick,
        onFinished() {
            telegraph.visible = false;
            sweepWind.visible = false;
        },
        onOfflineFinish(reason) {
            raid.resultClock = time.start(resultDelay(reason));
            presentRaidResult(options, readFacts());
            if (activeRun && !isRestoring()) persistRaidReward();
        },
    });
}

function showSavedRaidResult(
    { preview, onlineConfig, readOnline, activeRun, rehearsal },
    readSettlement,
    persistRaidReward,
    isSaved,
) {
    if (preview) {
        location.reload();
        return;
    }
    if (onlineConfig && !readSettlement().result) return;
    document.getElementById('raid-result').hidden = false;
    readOnline()?.close();
    if (activeRun) {
        if (!isSaved()) persistRaidReward();
        const target = document.getElementById(isSaved() ? 'retry-raid' : 'raid-result');
        target.focus();
    } else {
        document.getElementById('raid-reward-state').textContent = rehearsal
            ? '연습 전투 · 저장 및 보상 없음'
            : '그래픽 실험실 · 저장 및 보상 없음';
        document.getElementById('retry-raid').focus();
    }
}

function createRaidRewards(options, readSettlement, readFacts) {
    const {
        onlineConfig,
        completeProductRaid,
        resultRaidAction,
        readonlyTile,
        getItem,
        reloadAfterConflict,
    } = options;
    let rewardInFlight = false,
        rewardSaved = false;
    async function persistRaidReward() {
        if (rewardInFlight || rewardSaved || (onlineConfig && !readSettlement().result)) return;
        const facts = readSettlement().result ?? readFacts();
        rewardInFlight = true;
        const state = document.getElementById('raid-reward-state'),
            retrySave = document.getElementById('reward-retry');
        for (const id of ['retry-raid', 'result-gear', 'result-home'])
            document.getElementById(id).disabled = true;
        retrySave.hidden = true;
        state.classList.remove('error');
        state.textContent = '전투 결과 저장 중…';
        try {
            await reloadAfterConflict();
            const r = await completeProductRaid(facts.outcome, {
                damage: facts.damage,
                souls: facts.souls,
                ...facts.loot,
            });
            if (r) {
                document.getElementById('raid-reward-items').innerHTML = r.items
                    .map(getItem)
                    .filter(Boolean)
                    .map(readonlyTile)
                    .join('');
                state.textContent = r.items.length
                    ? `루팅한 장비 ${r.items.length}개 · 저장 완료`
                    : '전투 결과 저장 완료 · 루팅한 장비 없음';
            }
            document.getElementById('retry-raid').textContent = options.activeRun?.privateChannel
                ? options.returnToCommunity
                    ? '대기방으로 돌아가기'
                    : '메인으로'
                : resultRaidAction(facts.outcome).label;
            rewardSaved = true;
            for (const id of ['retry-raid', 'result-gear', 'result-home'])
                document.getElementById(id).disabled = false;
            const resultOverlay = document.getElementById('raid-result');
            if (!resultOverlay.hidden && document.activeElement === resultOverlay)
                document.getElementById('retry-raid').focus();
        } catch (error) {
            state.classList.add('error');
            state.textContent =
                '결과를 저장하지 못했습니다. 화면을 닫지 말고 다시 시도해 주세요.\n' +
                error.message;
            retrySave.hidden = false;
            if (!document.getElementById('raid-result').hidden) retrySave.focus();
        } finally {
            rewardInFlight = false;
        }
    }
    function showRaidResult() {
        showSavedRaidResult(options, readSettlement, persistRaidReward, () => rewardSaved);
    }

    return {
        persistRaidReward,
        showRaidResult,
        isSaved: () => rewardSaved,
        isWriting: () => rewardInFlight,
    };
}

function bindResultButtons(
    { activeRun, readOnline, retryProductRaid, showStatus, routeTo, onlineConfig },
    reward,
    settlement,
    readFacts,
) {
    document.getElementById('reward-retry').onclick = reward.persistRaidReward;
    document.getElementById('retry-raid').onclick = async () => {
        try {
            if (activeRun) {
                if (!reward.isSaved()) return;
                readOnline()?.close();
                if (activeRun.privateChannel) return routeTo('/', true);
                await retryProductRaid((settlement.result ?? readFacts()).outcome);
            } else location.reload();
        } catch (e) {
            showStatus(e.message, true);
        }
    };
    // The result buttons bind before the private seat has been assigned.
    if (onlineConfig?.partyRun || activeRun?.privateChannel) {
        document.getElementById('result-gear').hidden = true;
        document.getElementById('result-home').hidden = true;
        return;
    }
    document.getElementById('result-gear').onclick = () => {
        if (!activeRun || reward.isSaved()) {
            readOnline()?.close();
            routeTo('/equipment', true, activeRun ? { raidResultId: activeRun.id } : null);
        }
    };
    document.getElementById('result-home').onclick = () => {
        if (!activeRun || reward.isSaved()) {
            readOnline()?.close();
            routeTo('/', true);
        }
    };
}

function bindRaidExit(
    {
        exitRaid,
        appMode,
        rehearsal,
        routeTo,
        returnToCommunity,
        raid,
        resetInputs,
        readView,
        readOnline,
        completeProductRaid,
        onlineConfig,
        readConfirmedLoot,
        beforeVoluntaryLeave,
        showStatus,
    },
    reward,
    readFacts,
) {
    exitRaid.hidden = appMode !== 'raid' && !rehearsal;
    if (rehearsal) document.body.classList.add('product-raid');
    if (returnToCommunity) exitRaid.setAttribute('aria-label', '마을로 돌아가기');
    exitRaid.onclick = async () => {
        if (rehearsal) return routeTo('/', true);
        const facts = readFacts();
        if (facts.outcome !== 'playing' || reward.isWriting()) return;
        resetInputs();
        const question = returnToCommunity
            ? '던전을 나가고 마을로 돌아갈까요? 이미 주운 장비는 남아요.'
            : facts.phase === 'eliminated'
              ? '관전을 끝내고 나갈까요? 이미 주운 장비는 남아요.'
              : '던전을 나갈까요? 이미 주운 장비는 남아요.';
        if (!confirm(question)) {
            readView().focus({ preventScroll: true });
            return;
        }
        exitRaid.disabled = true;
        if (raid && !readOnline()) raid.status = 'abandoned';
        try {
            await completeProductRaid('abandoned', {
                damage: facts.damage,
                souls: facts.souls,
                ...(onlineConfig ? readConfirmedLoot() : facts.loot),
            });
            await beforeVoluntaryLeave?.();
            readOnline()?.close();
            if (returnToCommunity) returnToCommunity();
            else routeTo('/', true);
        } catch (e) {
            if (raid && !readOnline()) raid.status = 'playing';
            showStatus(e.message, true);
            exitRaid.disabled = false;
        }
    };
}

export function createRaidOutcome(options) {
    options.exitRaid = document.getElementById('raid-exit');
    const readFacts = options.readResultFacts ?? (() => settlementFacts(options));
    const reward = createRaidRewards(options, () => settlement, readFacts);
    const settlement = new ConfirmedRaidSettlement((facts) => {
        presentRaidResult(options, facts);
        options.readOnline()?.finish?.();
        if (options.activeRun) reward.persistRaidReward();
        setTimeout(reward.showRaidResult, resultDelay(facts.reason));
    });
    const finishRaid = options.readResultFacts
        ? undefined
        : createFinishRaid(options, readFacts, reward.persistRaidReward);
    bindResultButtons(options, reward, settlement, readFacts);
    bindRaidExit(options, reward, readFacts);
    return {
        finishRaid,
        acceptConfirmed: settlement.acceptConfirmed.bind(settlement),
        settlement,
        settlementFacts: readFacts,
        showRaidResult: reward.showRaidResult,
    };
}

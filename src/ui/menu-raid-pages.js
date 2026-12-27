import { RaidEntryScreen } from './raid-entry-screen.js';
import { bossForTier } from '../raid/boss-roster.js';
import { RaidCombatRules } from '../raid/simulation/rules.js';
import { ExpeditionTactics } from '../raid/simulation/expedition.js';
import { ProgressionProfile, DungeonTier, LOOT } from '../progression/model.js';

export class RaidMenuPages {
    #shellContent;
    constructor(shellContent) {
        this.#shellContent = shellContent;
    }
    renderStageMenu(p, menuState, nextTier, changedElsewhere, blocked) {
        const shellContent = this.#shellContent;
        const replayable = nextTier - 1;
        if (!replayable) {
            shellContent.innerHTML = `<div class="page"><section class="panel replay-empty" aria-labelledby="replay-title"><span aria-hidden="true">◇</span><h2 id="replay-title" tabindex="-1">아직 다시 도전할 보스가 없어요</h2><p>첫 번째 보스를 정복하면 여기서 다시 만날 수 있어요.</p><button type="button" class="primary" data-play data-entry-action ${changedElsewhere ? 'disabled' : ''}><span data-entry-label>게임 시작</span></button><span class="entry-sr-only" data-entry-live role="status"></span></section></div>`;
            return;
        }
        const t = DungeonTier.tierInfo(Math.min(menuState.tier ?? replayable, replayable));
        menuState.selectTier(t.tier);
        const form = bossForTier(t.tier).form;
        const opener = ExpeditionTactics.expeditionPattern(form, 0, false, false) ?? 'BOLT';
        const pattern = RaidCombatRules.createCombatRules(t.tier).bossPatterns[opener];
        const options = p.clears
            .slice(0, replayable)
            .map((count, index) => {
                const stage = DungeonTier.tierInfo(index + 1);
                return `<button type="button" class="tier ${t.tier === stage.tier ? 'selected' : ''}" data-tier="${stage.tier}" aria-pressed="${t.tier === stage.tier}"><span class="stage-mark" aria-hidden="true">${RaidEntryScreen.bossPortrait(stage.tier)}</span><span class="stage-name"><b>${stage.tier}단계</b><small>${bossForTier(stage.tier).name}</small></span><strong>✓ 정복 ${count}회</strong></button>`;
            })
            .join('');
        shellContent.innerHTML = `<div class="page replay-page"><div class="page-title"><h2 id="replay-title" tabindex="-1">다시 도전할 보스</h2></div><p class="helptext">선택한 스테이지로 입장하며 정복 기록은 유지돼요.</p><div class="dungeon-layout"><div class="panel"><h3 class="section-label">정복한 스테이지</h3><div class="dungeon-grid" role="group" aria-label="정복한 스테이지">${options}</div></div><section class="panel replay-detail" aria-labelledby="replay-boss"><div class="boss-preview"><span class="replay-boss-emblem">${RaidEntryScreen.bossPortrait(t.tier)}</span><div><h3 id="replay-boss">${bossForTier(t.tier).name}</h3><p>${t.tier}단계 · 보스 장비 ${LOOT.count}개 드롭 · 전장 루팅</p></div></div><button type="button" class="primary wide" data-enter="${t.tier}" data-entry-action ${blocked ? 'disabled' : ''}><span data-entry-label>${t.tier}단계 다시 도전</span></button><span class="entry-sr-only" data-entry-live role="status"></span><details class="boss-facts"><summary>보스 상세</summary><div class="info-rows"><div class="info-row"><span>체력</span><b>${t.hp.toLocaleString('ko-KR')}</b></div><div class="info-row"><span>${pattern.name} 피해</span><b>${Math.round(pattern.damage * t.scale)}</b></div><div class="info-row"><span>방어력</span><b>${t.armor}</b></div><div class="info-row"><span>무기 공격력 드롭</span><b>${t.attackMin} ~ ${t.attackMax}</b></div></div></details></section></div></div>`;
    }

    renderResultMenu(p, blocked, resultRaidAction, rewardTile) {
        const shellContent = this.#shellContent;
        const r = p.lastResult;
        const action = r ? resultRaidAction(r.status, r.tier) : null;
        shellContent.innerHTML = `<div class="page result-page"><div class="page-title"><h2>${r ? (r.status === 'cleared' ? '던전 정복!' : r.status === 'failed' ? '던전 실패' : '도전 종료') : '전투 기록 없음'}</h2><small>${r ? `${r.tier}단계` : ''}</small></div>${
            r
                ? `<div class="panel"><p class="helptext">보스 체력 감소 ${r.damage}% · 영혼 ${r.souls}마리</p><h3 class="section-label">${r.status === 'cleared' ? `장비 ${r.items.length}개 획득 · 저장 완료` : '전투 결과 저장 완료'}</h3><div class="result-items">${
                      r.items
                          .map((id) => ProgressionProfile.itemOf(p, id))
                          .filter(Boolean)
                          .map(rewardTile)
                          .join('') || '<div class="empty">획득 장비 없음</div>'
                  }</div></div>`
                : ''
        }<div class="result-buttons"><button type="button" class="primary" ${action ? `data-enter="${action.tier}"` : 'data-play'} data-entry-action ${blocked ? 'disabled' : ''}><span data-entry-label>${action?.label ?? '게임 시작'}</span></button><span class="entry-sr-only" data-entry-live role="status"></span><button type="button" data-nav="/equipment">장비</button><button type="button" data-nav="/">메인으로</button></div></div>`;
    }
}
export function renderStageMenu(shell, p, ...args) {
    return new RaidMenuPages(shell).renderStageMenu(p, ...args);
}
export function renderResultMenu(shell, p, ...args) {
    return new RaidMenuPages(shell).renderResultMenu(p, ...args);
}

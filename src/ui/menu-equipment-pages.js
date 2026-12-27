import { EquipmentIcons } from './equipment-icons.js';
import { HtmlText } from './html-text.js';
import {
    SLOT,
    RARITY,
    DEFINITIONS,
    ProgressionProfile,
    EquipmentFusion,
} from '../progression/model.js';
import { GearMenuView } from './menu-gear-views.js';

export class EquipmentMenuPages {
    #ports;
    constructor(shellContent, menuState) {
        this.#ports = { shellContent, menuState };
    }
    #revealSelectedGear(bag) {
        const selectedTile = bag.querySelector('[aria-pressed="true"]');
        if (selectedTile) {
            const viewport = bag.getBoundingClientRect();
            const tile = selectedTile.getBoundingClientRect();
            if (tile.top < viewport.top || tile.height >= viewport.height)
                bag.scrollTop += tile.top - viewport.top;
            else if (tile.bottom > viewport.bottom) bag.scrollTop += tile.bottom - viewport.bottom;
        }
    }

    renderEquipmentMenu(p, origin, nickname, returnActions, blocked) {
        const { shellContent, menuState } = this.#ports;
        const rewardItems = origin
            ? p.lastResult.items.map((id) => ProgressionProfile.itemOf(p, id)).filter(Boolean)
            : [];
        const firstReward =
            origin && menuState.rewardSelectionApplied !== origin.raidResultId
                ? (rewardItems.find((item) => ProgressionProfile.equipped(p, item.id)) ??
                  rewardItems[0])
                : null;
        if (origin) menuState.viewResult(origin.raidResultId);
        if (firstReward) {
            menuState.inspectReward(firstReward.id, DEFINITIONS[firstReward.defId].slot);
        }
        const rewardOrder = new Map(rewardItems.map((item, index) => [item.id, index]));
        const list = p.items
            .filter((item) => DEFINITIONS[item.defId].slot === menuState.slot)
            .sort(
                (a, b) =>
                    Number(ProgressionProfile.equipped(p, b.id)) -
                        Number(ProgressionProfile.equipped(p, a.id)) ||
                    (rewardOrder.get(a.id) ?? Infinity) - (rewardOrder.get(b.id) ?? Infinity) ||
                    b.rarity - a.rarity ||
                    b.tier - a.tier ||
                    Number(b.id.slice(1)) - Number(a.id.slice(1)),
            );
        const item =
            list.find((item) => item.id === menuState.item) ??
            ProgressionProfile.itemOf(p, p.equipped[menuState.slot]) ??
            list[0] ??
            null;
        menuState.selectItem(item?.id ?? null);
        const previousBag = shellContent.querySelector('.gear-bag-scroll');
        const sameBag = previousBag?.closest('.gear-bag').dataset.gearSlot === menuState.slot;
        const scrollTop = firstReward || !sameBag ? 0 : previousBag.scrollTop;
        shellContent.innerHTML = `<div class="page gear-page">
            ${GearMenuView.gearOverview(p, menuState.slot, nickname)}
            ${GearMenuView.gearSelection(p, item, menuState.slot)}
            ${GearMenuView.gearInventory(p, list, item, menuState.slot, origin ? p.lastResult.items : [])}
            <div class="gear-footer">${GearMenuView.gearActions(p, item, blocked)}${returnActions}</div>
        </div>`;
        const bag = shellContent.querySelector('.gear-bag-scroll');
        bag.scrollTop = scrollTop;
        this.#revealSelectedGear(bag);
    }

    static #renderMaterialChoices(showMaterials, eligible, d, slots, donorPage) {
        return showMaterials
            ? `<section class="panel forge-materials" aria-labelledby="forge-material-title"><div class="forge-section-heading"><h2 id="forge-material-title">1. 재료 고르기</h2><small>${eligible.length}개</small></div><p class="helptext">같은 부위의 미장착 장비만 쓸 수 있어요.</p>${GearMenuView.forgeMaterials(eligible, d?.id, donorPage)}</section>`
            : `<div class="forge-empty-state" role="status"><b>${slots.remaining ? '쓸 수 있는 재료가 없어요' : '합성 한도를 다 썼어요'}</b><p>${slots.remaining ? '같은 부위의 미장착 장비가 하나 더 필요해요.' : '다른 장비를 골라 주세요.'}</p></div>`;
    }

    static #renderForgeOutcome(d, completed, rows, def) {
        return d || completed
            ? `<section class="panel forge-panel${completed ? ' forge-result' : ''}" aria-labelledby="forge-result-title" tabindex="-1"><div class="forge-section-heading"><h2 id="forge-result-title">${completed ? '✓ 합성 완료' : '2. 합성 결과'}</h2>${completed ? '<small>재료 1개 사용</small>' : `<button type="button" data-clear-donor>선택 해제</button>`}</div>
            ${d ? `<p class="forge-consumed-name">${HtmlText.escapeHTML(DEFINITIONS[d.defId].name)} 1개 소모</p>` : ''}
            ${completed || rows.length ? GearMenuView.fusionStatRows(completed || rows, def) : '<p class="helptext">오르는 스탯이 없어 재료를 소모하지 않아요.</p>'}</section>`
            : '';
    }

    static #forgeButtonLabel(slots, eligible, d, possible) {
        if (!slots.remaining) return '합성 한도 도달';
        if (!eligible.length) return '재료 없음';
        if (!d) return '재료를 골라 주세요';
        return possible ? '합성 확인' : '오르는 스탯 없음';
    }

    renderForgeMenu(p, returnActions, blocked) {
        const { shellContent, menuState } = this.#ports;
        const m =
            ProgressionProfile.itemOf(p, menuState.main) ??
            ProgressionProfile.itemOf(p, p.equipped[menuState.slot]) ??
            p.items.find((item) => DEFINITIONS[item.defId].slot === menuState.slot);
        const back = '<button type="button" data-nav="/equipment">장비로</button>';
        if (!m) {
            shellContent.innerHTML = `<div class="page forge-page">${GearMenuView.slotStrip(p, menuState.slot)}<div class="forge-empty-state" role="status"><b>합성할 ${SLOT[menuState.slot]}가 없어요</b><p>던전에서 장비를 주운 뒤 다시 와 주세요.</p></div><div class="forge-footer">${back}${returnActions}</div></div>`;
            return;
        }
        const def = DEFINITIONS[m.defId];
        const rarity = RARITY[m.rarity];
        menuState.reconcileForgeMain(m.id, def.slot);
        const eligible = p.items.filter(
            (item) =>
                DEFINITIONS[item.defId].slot === def.slot &&
                item.id !== m.id &&
                !ProgressionProfile.equipped(p, item.id),
        );
        const d = eligible.find((item) => item.id === menuState.donor);
        menuState.reconcileDonor(d?.id ?? null);
        const slots = EquipmentFusion.fusionSlots(m);
        const rows = EquipmentFusion.previewFusion(m, d);
        const possible = slots.remaining > 0 && rows.length > 0;
        const completed = menuState.forgeResult;
        const showMaterials = slots.remaining > 0 && eligible.length > 0;
        const list = shellContent.querySelector('.forge-list');
        const scrollTop =
            list?.dataset.main === m.id && list.dataset.page === String(menuState.donorPage)
                ? list.scrollTop
                : 0;
        const materials = EquipmentMenuPages.#renderMaterialChoices(
            showMaterials,
            eligible,
            d,
            slots,
            menuState.donorPage,
        );
        const result = EquipmentMenuPages.#renderForgeOutcome(d, completed, rows, def);
        const label = EquipmentMenuPages.#forgeButtonLabel(slots, eligible, d, possible);
        shellContent.innerHTML = `<div class="page forge-page">${GearMenuView.slotStrip(p, menuState.slot)}
        <div class="panel forge-target">${EquipmentIcons.iconMarkup(def.slot, rarity.color)}<div><small>유지할 장비 · 합성 ${slots.used}/${slots.max}</small><strong style="color:${rarity.color}">${HtmlText.escapeHTML(def.name)}</strong></div>${back}</div>
        ${materials}${result}<div class="forge-footer"><button type="button" data-confirm-forge ${possible && !p.run && !blocked ? 'class="primary"' : 'disabled'}>${label}</button>${returnActions}</div></div>`;
        const nextList = shellContent.querySelector('.forge-list');
        if (nextList) {
            nextList.dataset.main = m.id;
            nextList.dataset.page = menuState.donorPage;
            nextList.scrollTop = scrollTop;
        }
    }
}
export function renderEquipmentMenu(shell, p, menuState, ...args) {
    return new EquipmentMenuPages(shell, menuState).renderEquipmentMenu(p, ...args);
}
export function renderForgeMenu(shell, p, menuState, ...args) {
    return new EquipmentMenuPages(shell, menuState).renderForgeMenu(p, ...args);
}

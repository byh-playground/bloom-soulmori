import { formatStat, integerText } from './numbers.js';
import { iconMarkup } from './equipment-icons.js';
import { escapeHTML } from './html-text.js';
import { ArcherLooks } from '../progression/looks.js';
import {
    SLOT,
    RARITY,
    STAT,
    DEFINITIONS,
    ProgressionProfile,
    EquipmentFusion,
    RaidLoadout,
} from '../progression/model.js';

// The comparison computes read-only values using the progression model; it never edits a profile.
export class GearStatPreview {
    static #effectiveStats = [
        ['power', '공격력'],
        ['hp', '최대 체력'],
        ['rate', '초당 공격'],
        ['range', '사거리'],
        ['armor', '방어력'],
        ['crit', '치명타 확률', 100, '%'],
        ['critMult', '치명타 배율', 1, '배'],
        ['pen', '방어 관통'],
        ['penRatio', '비율 관통', 100, '%'],
        ['reduction', '피해 감소', 100, '%'],
        ['shield', '보호막'],
        ['regen', '초당 체력 재생'],
        ['regenRatio', '초당 비례 재생', 100, '%'],
        ['steal', '흡혈', 100, '%'],
        ['move', '이동 속도'],
        ['dashDistance', '대시 거리'],
        ['dashCooldown', '대시 재사용', 0.001, '초'],
        ['projectileSpeed', '화살 속도 보너스'],
        ['scatter', '영혼 확산 화살 수'],
        ['soulDurationMs', '영혼 지속시간', 0.001, '초'],
        ['pickup', '영혼 회수 반경'],
        ['soulDamage', '영혼 피해 배율', 1, '배'],
        ['soulMove', '영혼 이동 속도'],
        ['soulRate', '영혼 초당 공격'],
        ['soulRange', '영혼 사거리'],
    ];
    static gearComparisonStats(profile, selected) {
        const currentLoadout = ProgressionProfile.getLoadout(profile);
        const before = RaidLoadout.computeProfile(currentLoadout);
        const after = RaidLoadout.computeProfile({
            ...currentLoadout,
            [DEFINITIONS[selected.defId].slot]: selected,
        });
        return GearStatPreview.#effectiveStats.map(([key, name, scale = 1, unit = '']) => {
            const from = before[key] * scale;
            const to = after[key] * scale;
            const change = to - from;
            // Ignore only numerical noise from summation order, not genuine fractional gains.
            const diff =
                Math.abs(change) <= Number.EPSILON * Math.max(1, Math.abs(from), Math.abs(to)) * 16
                    ? 0
                    : change;
            const gain = key === 'dashCooldown' ? diff < 0 : diff > 0;
            return { key, name, from, to, unit, diff, gain };
        });
    }
}

export class GearForgeAvailability {
    static hasFusionMaterials(profile) {
        const unequipped = new Map();
        for (const item of profile.items) {
            if (ProgressionProfile.equipped(profile, item.id)) continue;
            const { slot } = DEFINITIONS[item.defId];
            unequipped.set(slot, (unequipped.get(slot) ?? 0) + 1);
        }
        return profile.items.some(
            (item) =>
                EquipmentFusion.fusionSlots(item).remaining &&
                (unequipped.get(DEFINITIONS[item.defId].slot) ?? 0) >=
                    (ProgressionProfile.equipped(profile, item.id) ? 1 : 2),
        );
    }

    static gearActionHint(profile, blocked, slots, canForge) {
        if (blocked) return '저장 상태가 바뀌었어요. 새로고침한 뒤 변경해 주세요.';
        if (profile.run) return '진행 중인 레이드가 끝난 뒤 장비를 바꿀 수 있어요.';
        if (!slots.remaining) return '합성 한도를 다 사용했어요.';
        return canForge ? '' : '합성하려면 같은 부위의 미장착 재료가 필요해요.';
    }

    static canForge(profile, selected, slots) {
        const def = DEFINITIONS[selected.defId];
        return (
            slots.remaining > 0 &&
            profile.items.some(
                (item) =>
                    item.id !== selected.id &&
                    DEFINITIONS[item.defId].slot === def.slot &&
                    !ProgressionProfile.equipped(profile, item.id) &&
                    EquipmentFusion.previewFusion(selected, item).length > 0,
            )
        );
    }
}

export class GearMenuView {
    static #statText(id, value, def) {
        return formatStat(id, value, !(id === 'power' && def.slot === 'weapon'));
    }

    static #itemTile(i, action, selected = false, extra = '', compact = false) {
        const d = DEFINITIONS[i.defId],
            r = RARITY[i.rarity],
            base = i.stats[d.base];
        return `<button type="button" class="item-tile${selected ? ' selected' : ''}" ${action} style="border-color:${selected ? '#e9cd8a' : r.color + '77'}">${iconMarkup(d.slot, r.color)}<span class="tile-text"><b style="color:${r.color}">${escapeHTML(d.name)}</b><small>${r.name} · ${compact ? '' : `${i.tier}단계 · ${STAT[d.base].name} `}${GearMenuView.#statText(d.base, base.current, d)}</small>${extra}</span></button>`;
    }

    static rewardTileFor(profile, item) {
        const def = DEFINITIONS[item.defId];
        const rarity = RARITY[item.rarity];
        const worn = ProgressionProfile.equipped(profile, item.id);
        const stats = GearStatPreview.gearComparisonStats(profile, item);
        const preview = stats.find(({ key }) => key === def.base);
        const summary = preview.diff
            ? `${preview.name} ${integerText(preview.from)}${preview.unit} → <strong class="${preview.gain ? 'gain' : 'loss'}">${integerText(preview.to)}${preview.unit}</strong>`
            : `${preview.name} ${integerText(preview.to)}${preview.unit}`;
        return `<button type="button" class="item-tile" data-reward="${item.id}" aria-haspopup="dialog" style="border-color:${rarity.color}77">
        ${iconMarkup(def.slot, rarity.color)}
        <span class="tile-text"><b style="color:${rarity.color}">${escapeHTML(def.name)} · ${rarity.name}</b><small>${summary}</small></span>
        <span class="reward-action">${worn ? '장착 중' : '비교 ›'}</span>
    </button>`;
    }

    static statsStrip(profile) {
        const x = RaidLoadout.computeProfile(ProgressionProfile.getLoadout(profile));
        return `<div class="stats-strip">${[
            ['공격력', x.power],
            ['최대 체력', x.hp],
            ['공격 횟수/초', x.rate],
            ['회수 반경', x.pickup],
        ]
            .map(
                ([n, v]) =>
                    `<div class="stat-box"><small>${n}</small><b>${integerText(v)}</b></div>`,
            )
            .join('')}</div>`;
    }

    static #slotButton(profile, slot, selection, compact = false) {
        const item = ProgressionProfile.itemOf(profile, profile.equipped[slot]);
        const name = item ? DEFINITIONS[item.defId].name : '미장착';
        const color = item ? RARITY[item.rarity].color : '#9daebf';
        const selected = selection === slot;
        return `<button type="button" data-slot="${slot}" class="slot-btn ${selected ? 'selected' : ''}${item ? '' : ' empty-slot'}" aria-pressed="${selected}" aria-label="${SLOT[slot]} · ${escapeHTML(name)}${item ? ' 장착 중' : ''}" ${compact ? `style="--slot-rarity:${color}"` : ''}>${iconMarkup(slot, color)}<span class="slot-name">${SLOT[slot]}</span><span class="slot-item" style="color:${color}">${escapeHTML(name)}</span></button>`;
    }

    static slotStrip(profile, selection) {
        return `<div class="slot-grid" role="group" aria-label="장비 슬롯">${Object.keys(SLOT)
            .map((slot) => GearMenuView.#slotButton(profile, slot, selection))
            .join('')}</div>`;
    }

    static gearOverview(profile, selection, nickname) {
        const { power, hp } = RaidLoadout.computeProfile(ProgressionProfile.getLoadout(profile));
        const slots = (list) =>
            list.map((slot) => GearMenuView.#slotButton(profile, slot, selection, true)).join('');
        return `<section class="gear-overview" aria-labelledby="gear-hero-title">
        <header class="gear-overview-head"><h2 id="gear-hero-title">내 궁수</h2><span>${escapeHTML(nickname)}</span></header>
        <div class="gear-paper-doll" role="group" aria-label="착용 중인 장비 슬롯">
            <div class="gear-side-slots">${slots(['weapon', 'armor', 'accessory'])}</div>
            <div class="gear-portrait">
                <img src="./src/assets/archer-${ArcherLooks.normalize(profile.look)}.png" width="76" height="76" alt="" draggable="false">
            </div>
            <div class="gear-side-slots">${slots(['head', 'boots', 'soul'])}</div>
        </div>
        <div class="gear-overview-stats" aria-label="현재 전투 능력치"><span>공격력 <strong>${formatStat('power', power, false)}</strong></span><span>최대 체력 <strong>${formatStat('hp', hp, false)}</strong></span></div>
    </section>`;
    }

    static forgeMaterials(items, selected, donorPage) {
        const size = 4;
        const pages = Math.ceil(items.length / size);
        const page = Math.min(Math.max(0, donorPage), Math.max(0, pages - 1));
        return `<div class="inventory-list forge-list">${items
            .slice(page * size, page * size + size)
            .map((item) =>
                GearMenuView.#itemTile(
                    item,
                    `data-donor="${item.id}" aria-pressed="${item.id === selected}"`,
                    item.id === selected,
                    '',
                    true,
                ),
            )
            .join(
                '',
            )}</div>${pages > 1 ? `<div class="paging"><button type="button" data-donor-page="${page - 1}" ${page === 0 ? 'disabled' : ''} aria-label="이전 재료 페이지">‹</button><span>${page + 1} / ${pages}</span><button type="button" data-donor-page="${page + 1}" ${page + 1 >= pages ? 'disabled' : ''} aria-label="다음 재료 페이지">›</button></div>` : ''}`;
    }

    static fusionStatRows(rows, definition) {
        return `<ul class="forge-stat-rows">${rows
            .map(
                ({ id, from, to, capped }) =>
                    `<li><span>${STAT[id].name}</span><span>${GearMenuView.#statText(id, from, definition)} → <strong>${GearMenuView.#statText(id, to, definition)}</strong> <b class="gain forge-gain">${formatStat(id, to - from)}${capped ? ' (상한)' : ''}</b></span></li>`,
            )
            .join('')}</ul>`;
    }

    static #gearItemSummary(item, label, selected = false) {
        if (!item)
            return `<article class="gear-item-card gear-vacant"><small>${label}</small><b>미장착</b></article>`;
        const def = DEFINITIONS[item.defId];
        const rarity = RARITY[item.rarity];
        return `<article class="gear-item-card ${selected ? 'gear-candidate' : ''}" style="--item-tier:${rarity.color}">
        <small>${label}</small>
        <div>${iconMarkup(def.slot, rarity.color)}<span><b>${escapeHTML(def.name)}</b><small>${rarity.name} · ${item.tier}단계</small></span></div>
        <p>${STAT[def.base].name} <strong>${GearMenuView.#statText(def.base, item.stats[def.base].current, def)}</strong></p>
    </article>`;
    }

    static #gearDeltaRows(profile, selected) {
        return GearStatPreview.gearComparisonStats(profile, selected)
            .filter(({ diff }) => diff)
            .map(({ name, from, to, unit, diff, gain }) => {
                const deltaUnit = unit === '%' ? '%p' : unit;
                const change = integerText(diff, { signed: true });
                const label =
                    change === '0' ? (diff > 0 ? '소폭 증가' : '소폭 감소') : change + deltaUnit;
                return `<div class="gear-delta-row"><span>${name}</span><span>${integerText(from)}${unit} <span aria-hidden="true">→</span> <b>${integerText(to)}${unit}</b></span><strong class="${gain ? 'gain' : 'loss'}"><span class="entry-sr-only">${gain ? '개선' : '악화'}</span>${label}</strong></div>`;
            });
    }

    static gearComparison(profile, selected, alternatives) {
        const def = DEFINITIONS[selected.defId];
        const current = ProgressionProfile.itemOf(profile, profile.equipped[def.slot]);
        const same = current?.id === selected.id;
        const changes = same ? [] : GearMenuView.#gearDeltaRows(profile, selected);
        const focusTitle = same ? '현재 장착' : '장착하면 이렇게 바뀌어요';
        const currentEffect = current ? DEFINITIONS[current.defId].effect : '없음';
        const changedEffect = currentEffect !== def.effect;
        return `<section class="panel gear-compare" aria-labelledby="gear-comparison-heading">
        <h2 id="gear-comparison-heading">${focusTitle}</h2>
        <div class="gear-compare-cards ${same ? 'gear-current-only' : ''}">${GearMenuView.#gearItemSummary(current, '장착 중')}${same ? '' : GearMenuView.#gearItemSummary(selected, '선택 장비', true)}</div>
        ${same && alternatives !== null ? `<p class="gear-hint">${alternatives ? '보관함에서 다른 장비를 고르면 바뀌는 수치만 보여줘요.' : '이 슬롯에 비교할 장비가 없어요. 레이드 보상에서 장비를 얻을 수 있어요.'}</p>` : ''}
        ${!same ? `<div class="gear-deltas" aria-label="장착 시 능력치 변화">${changes.join('') || '<p class="gear-hint">장착 후 달라지는 능력치가 없어요.</p>'}</div>` : ''}
        <details class="gear-effect"${changedEffect ? ' open' : ''}><summary>고유 효과${changedEffect ? ' 변화' : ''}</summary>
            ${changedEffect ? `<p>현재 · ${escapeHTML(currentEffect)}</p>` : ''}<p>${changedEffect ? '장착 후 · ' : ''}${escapeHTML(def.effect)}</p>
        </details>
    </section>`;
    }

    static gearActions(profile, selected, blocked) {
        if (!selected) return '';
        const def = DEFINITIONS[selected.defId];
        const same = ProgressionProfile.equipped(profile, selected.id);
        const slots = EquipmentFusion.fusionSlots(selected);
        const canForge = GearForgeAvailability.canForge(profile, selected, slots);
        const locked = profile.run || blocked;
        const hint = GearForgeAvailability.gearActionHint(profile, blocked, slots, canForge);
        return `<div class="gear-dock" aria-label="선택 장비 작업">${hint ? `<p>${hint}</p>` : ''}<div class="gear-dock-actions">
        <button type="button" ${same ? 'class="gear-worn" disabled' : 'class="primary"'} data-equip="${selected.id}" ${!same && locked ? 'disabled' : ''}>${same ? '장착 중' : `${escapeHTML(def.name)} 장착`}</button>
        <button type="button" data-forge-main="${selected.id}" ${locked || !canForge ? 'disabled' : ''}>합성 ${slots.used}/${slots.max}</button>
    </div></div>`;
    }

    static gearSelection(profile, selected, slot) {
        if (!selected)
            return `<div class="gear-selection">
        <span><small>${SLOT[slot]}</small><b>미장착</b></span>
        <button type="button" data-gear-details="stats">능력치</button></div>`;
        const def = DEFINITIONS[selected.defId];
        const same = ProgressionProfile.equipped(profile, selected.id);
        return `<div class="gear-selection">
        <span><small>${same ? '장착 중' : '선택 장비'}</small><b>${escapeHTML(def.name)}</b></span>
        <button type="button" id="gear-compare-title" data-gear-details="compare">${same ? '장비 상세' : '교체 비교'}</button>
        <button type="button" data-gear-details="stats">능력치</button>
    </div>`;
    }

    static gearInventory(profile, items, selected, slot, rewardIds) {
        const rewards = new Set(rewardIds);
        return `<section class="panel gear-bag" data-gear-slot="${slot}" aria-labelledby="gear-bag-title"><div class="gear-bag-head">
        <h2 id="gear-bag-title">${SLOT[slot]} 보관함</h2><small>${items.length}개</small></div>
        <div class="gear-bag-scroll" role="region" aria-label="보유 장비 목록" tabindex="0"><div class="inventory-list">${
            items.length
                ? items
                      .map((item) =>
                          GearMenuView.#itemTile(
                              item,
                              `data-item="${item.id}" aria-pressed="${selected?.id === item.id}"`,
                              selected?.id === item.id,
                              ProgressionProfile.equipped(profile, item.id)
                                  ? '<span class="equipped-tag">장착 중</span>'
                                  : rewards.has(item.id)
                                    ? '<span class="gear-reward-tag">이번 보상</span>'
                                    : '',
                          ),
                      )
                      .join('')
                : '<p class="empty">보유 장비가 없어요. 던전에서 장비를 주울 수 있어요.</p>'
        }</div></div>
    </section>`;
    }
}

// Closed-module migration adapters: callers still use these named functions until integration.
export const rewardTileFor = GearMenuView.rewardTileFor;
export const statsStrip = GearMenuView.statsStrip;
export const slotStrip = GearMenuView.slotStrip;
export const gearOverview = GearMenuView.gearOverview;
export const forgeMaterials = GearMenuView.forgeMaterials;
export const fusionStatRows = GearMenuView.fusionStatRows;
export const gearComparison = GearMenuView.gearComparison;
export const hasFusionMaterials = GearForgeAvailability.hasFusionMaterials;
export const gearActions = GearMenuView.gearActions;
export const gearSelection = GearMenuView.gearSelection;
export const gearInventory = GearMenuView.gearInventory;

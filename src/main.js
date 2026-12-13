import { formatStat, integerText } from './ui/numbers.js';
import { iconMarkup } from './ui/equipment-icons.js';
import { preparePwaIsolationReload, registerPwa } from './vendor/gamekit/pwa.js';
import { createGuestProfile, formatGuestDisplayTag } from './vendor/gamekit/transport.js';
import {
    RaidJoinError,
    RaidSessionInvalidError,
    removeRaidSession,
    resolveRaidEntry,
} from './raid/entry.js';
import { createCombatRules } from './raid/rules.js';
import { expeditionPattern } from './raid/expedition.js';
import { normalizeLook } from './progression/looks.js';
import { openArcherPicker } from './ui/archer-picker.js';
import { bossForTier } from './raid/boss-roster.js';
import { bossPortrait, raidEntryHome, setEntryFeedback } from './ui/raid-entry-screen.js';
import { VERSION } from './version.js';
import { RAID_COMPATIBILITY } from './raid/network-settings.js';
import { createProgressSave } from './progression/storage.js';
import {
    SLOT,
    RARITY,
    LOOT,
    STAT,
    DEFINITIONS,
    tierInfo,
    defaultProfile,
    itemOf,
    equipped,
    getLoadout,
    equipItem,
    previewFusion,
    fuseItem,
    fusionSlots,
    beginProgressionRun,
    getStageProgress,
    settleRun,
    collectFieldLoot,
    computeProfile,
} from './progression/model.js';

const query = new URLSearchParams(location.search);
const preview = query.get('preview') === '1';
const artLab = !preview && ['R1', 'R2', 'R3', 'R4'].includes(query.get('scene'));
const laboratory = preview || artLab;
const guestProfile = laboratory ? null : createGuestProfile({ gameCode: 'soulmori', locale: 'ko' });
const healthMeta = document.querySelector('meta[name="soulmori-multiplayer-health"]');
const localRelay = ['localhost', '127.0.0.1'].includes(location.hostname)
    ? query.get('relay')
    : null;
const healthUrl = localRelay || healthMeta?.content.trim();
function guestLabel() {
    const { nickname, displayId } = guestProfile.get();
    return nickname + (formatGuestDisplayTag(displayId) ?? '');
}
const routeNow = () => location.hash.slice(1) || '/';
const raidRoute = (r) => /^\/raid\/([1-9]\d*)$/.exec(r);
const homeRoutes = new Set(['/', '/dungeons', '/equipment', '/forge', '/result']);
const seedNow = () => crypto.getRandomValues(new Uint32Array(1))[0];
const escapeHTML = (v) =>
    String(v).replace(
        /[&<>"']/g,
        (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
    );
const loadingEl = document.getElementById('loading');
const shell = document.getElementById('app-shell');
const shellContent = document.getElementById('app-content');
const shellStatus = document.getElementById('app-status');
const shellHead = document.getElementById('app-head');
const pwaScope = window.self === window.top && !laboratory && !query.has('debug');
const standalone = matchMedia('(display-mode: standalone)');
const appleMobile =
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
function syncInstallButton() {
    const button = shellContent.querySelector('[data-install-app]');
    if (!button) return;
    const show =
        pwaScope &&
        !standalone.matches &&
        !navigator.standalone &&
        (pwa?.installable || appleMobile);
    if (!show && document.activeElement === button)
        shellContent.querySelector('.main-play')?.focus();
    button.hidden = !show;
}
const pwa = pwaScope
    ? registerPwa({
          serviceWorker: './sw.js',
          onError: (error) => console.warn('PWA:', error.message),
          onInstallable: syncInstallButton,
      })
    : null;
if (pwa) {
    window.addEventListener('appinstalled', syncInstallButton);
    standalone.addEventListener('change', syncInstallButton);
}
let save = null,
    saveFailure = null,
    appMode = 'menu',
    activeRun = null,
    changedElsewhere = false;
if (!laboratory) {
    try {
        save = createProgressSave(seedNow);
        await save.load();
        save.onExternalChange(() => {
            changedElsewhere = true;
            if (appMode === 'menu') {
                showStatus('다른 탭에서 저장이 변경됐어요. 새로고침 후 계속해 주세요.', true);
                if (!shell.hidden) renderMenu();
            }
        });
    } catch (e) {
        saveFailure = e;
    }
}
if (laboratory) {
    appMode = 'lab';
    if (preview) {
        document.body.classList.add('preview-mode');
        if (parent !== window) parent.postMessage({ type: 'soulmori-demo-loading' }, '*');
    }
} else if (save && !saveFailure) {
    const match = raidRoute(routeNow());
    if (match && save.data.run && String(save.data.run.id) === match[1]) {
        activeRun = structuredClone(save.data.run);
        appMode = 'raid';
        document.body.classList.add('product-raid');
    } else if (match) {
        history.replaceState(
            null,
            '',
            save.data.lastResult?.id === Number(match[1]) ? '#/result' : '#/',
        );
    }
}
const launchProfile = computeProfile(
    activeRun?.loadout ?? getLoadout(defaultProfile(1)),
    laboratory ? query.get('look') : activeRun?.look,
);
// Only isolated demos and R4 rehearsals accept a URL tier. Product raids use their ticket.
const requestedTier = query.get('tier');
const validTier = /^[1-9]\d*$/.test(requestedTier) && Number(requestedTier) <= LOOT.tiers;
const rehearsal = artLab && query.get('scene') === 'R4' && validTier;
const dungeonTier =
    activeRun?.tier || ((preview || rehearsal) && validTier ? Number(requestedTier) : 1);
const launchSeed = activeRun?.seed ?? 1209;

let menuState = {
    tier: null,
    slot: 'weapon',
    item: null,
    main: null,
    donor: null,
    donorPage: 0,
    forgeResult: null,
    rewardSelectionApplied: null,
};
let busy = false,
    pendingEntry = null,
    statusTimer = 0,
    demoFrame = null,
    dialogReturnFocus = null;
function showStatus(text, persistent = false) {
    shellStatus.textContent = text;
    shellStatus.hidden = false;
    clearTimeout(statusTimer);
    if (!persistent) statusTimer = setTimeout(() => (shellStatus.hidden = true), 3000);
}
function routeTo(path, replace = false, state = null) {
    if (laboratory) {
        const u = new URL(location.href);
        u.search = '';
        u.hash = path;
        location.href = u.href;
        return;
    }
    if (routeNow() === path) {
        if (appMode === 'menu') renderMenu();
        return;
    }
    if (replace) {
        history.replaceState(state, '', '#' + path);
        if (appMode === 'menu' && !raidRoute(path)) renderMenu();
        else location.reload();
    } else if (state && appMode === 'menu') {
        history.pushState(state, '', '#' + path);
        renderMenu();
        focusMenuHeading(path);
    } else location.hash = path;
}
function focusMenuHeading(path) {
    if (path === '/') shellContent.querySelector('.main-play')?.focus();
    else if (path === '/dungeons') document.getElementById('replay-title')?.focus();
    else document.getElementById('app-title')?.focus();
}
function gearOrigin() {
    const id = history.state?.raidResultId;
    return id && id === current().lastResult?.id ? { raidResultId: id } : null;
}
function gearReturnActions(blocked) {
    if (!gearOrigin()) return '';
    const r = current().lastResult;
    const action = resultRaidAction(r.status, r.tier);
    return `<footer class="gear-return" aria-label="다음 도전"><button type="button" data-nav="/result">전투 결과</button><button type="button" class="primary" data-enter="${action.tier}" data-entry-action ${blocked ? 'disabled' : ''}><span data-entry-label>${action.label}</span></button><span class="entry-sr-only" data-entry-live role="status"></span></footer>`;
}
function current() {
    return save.data;
}
async function mutate(fn) {
    if (busy || !save || saveFailure || changedElsewhere)
        throw Error(
            changedElsewhere
                ? '저장이 변경되었습니다. 새로고침해 주세요.'
                : '저장 작업이 진행 중이거나 사용할 수 없습니다.',
        );
    busy = true;
    try {
        let result;
        await save.update((p) => {
            result = fn(p);
            if (result === null) return false;
        });
        return result;
    } finally {
        busy = false;
    }
}
function setMenuVisible() {
    document.body.classList.add('menu-mode');
    shell.hidden = false;
    loadingEl.hidden = true;
}
function statText(id, value, def) {
    return formatStat(id, value, !(id === 'power' && def.slot === 'weapon'));
}
function itemTile(i, action, selected = false, extra = '', compact = false) {
    const d = DEFINITIONS[i.defId],
        r = RARITY[i.rarity],
        base = i.stats[d.base];
    return `<button type="button" class="item-tile${selected ? ' selected' : ''}" ${action} style="border-color:${selected ? '#e9cd8a' : r.color + '77'}">${iconMarkup(d.slot, r.color)}<span class="tile-text"><b style="color:${r.color}">${escapeHTML(d.name)}</b><small>${r.name} · ${compact ? '' : `${i.tier}단계 · ${STAT[d.base].name} `}${statText(d.base, base.current, d)}</small>${extra}</span></button>`;
}
function rewardTile(item) {
    const profile = current();
    const def = DEFINITIONS[item.defId];
    const rarity = RARITY[item.rarity];
    const worn = equipped(profile, item.id);
    const stats = gearComparisonStats(profile, item);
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
function showRewardComparison(tile) {
    const profile = current();
    const id = tile.dataset.reward;
    const selected = itemOf(profile, id);
    if (!selected || !profile.lastResult?.items.includes(id)) return;
    const dialog = gearDialog;
    const content = dialog.querySelector('.gear-dialog-scroll');
    const actions = dialog.querySelector('.detail-actions');
    const worn = equipped(profile, id);
    dialogReturnFocus = tile;
    dialog.querySelector('h3').textContent = worn ? '장착한 보상' : '보상 장비 비교';
    content.innerHTML = gearComparison(profile, selected, null);
    if (!worn && !profile.run && !changedElsewhere) {
        const equip = document.createElement('button');
        equip.type = 'button';
        equip.className = 'primary';
        equip.textContent = '바로 장착';
        actions.append(equip);
        dialog.addEventListener('close', () => equip.remove(), { once: true });
        equip.onclick = async () => {
            if (busy || pendingEntry) return;
            const close = actions.querySelector('[type="submit"]');
            const preventCancel = (event) => event.preventDefault();
            dialog.addEventListener('cancel', preventCancel);
            close.disabled = equip.disabled = true;
            try {
                await mutate((p) => equipItem(p, id));
                const list = tile.closest('.result-items');
                list.innerHTML = current()
                    .lastResult.items.map((rewardId) => itemOf(current(), rewardId))
                    .filter(Boolean)
                    .map(rewardTile)
                    .join('');
                dialogReturnFocus = list.querySelector(`[data-reward="${id}"]`);
                showStatus(`${DEFINITIONS[selected.defId].name} 장착 완료`);
            } catch (error) {
                if (error.kind === 'conflict') changedElsewhere = true;
                showStatus(error.message, true);
            } finally {
                close.disabled = false;
                dialog.removeEventListener('cancel', preventCancel);
                dialog.close();
            }
        };
    }
    dialog.showModal();
    content.scrollTop = 0;
}
function statsStrip() {
    const x = computeProfile(getLoadout(current()));
    return `<div class="stats-strip">${[
        ['공격력', x.power],
        ['최대 체력', x.hp],
        ['공격 횟수/초', x.rate],
        ['회수 반경', x.pickup],
    ]
        .map(([n, v]) => `<div class="stat-box"><small>${n}</small><b>${integerText(v)}</b></div>`)
        .join('')}</div>`;
}
function slotButton(profile, slot, compact = false) {
    const item = itemOf(profile, profile.equipped[slot]);
    const name = item ? DEFINITIONS[item.defId].name : '미장착';
    const color = item ? RARITY[item.rarity].color : '#9daebf';
    const selected = menuState.slot === slot;
    return `<button type="button" data-slot="${slot}" class="slot-btn ${selected ? 'selected' : ''}${item ? '' : ' empty-slot'}" aria-pressed="${selected}" aria-label="${SLOT[slot]} · ${escapeHTML(name)}${item ? ' 장착 중' : ''}" ${compact ? `style="--slot-rarity:${color}"` : ''}>${iconMarkup(slot, color)}<span class="slot-name">${SLOT[slot]}</span><span class="slot-item" style="color:${color}">${escapeHTML(name)}</span></button>`;
}
function slotStrip() {
    const profile = current();
    return `<div class="slot-grid" role="group" aria-label="장비 슬롯">${Object.keys(SLOT)
        .map((slot) => slotButton(profile, slot))
        .join('')}</div>`;
}
function gearOverview(profile) {
    const { power, hp } = computeProfile(getLoadout(profile));
    const slots = (list) => list.map((slot) => slotButton(profile, slot, true)).join('');
    return `<section class="gear-overview" aria-labelledby="gear-hero-title">
        <header class="gear-overview-head"><h2 id="gear-hero-title">내 궁수</h2><span>${escapeHTML(guestLabel())}</span></header>
        <div class="gear-paper-doll" role="group" aria-label="착용 중인 장비 슬롯">
            <div class="gear-side-slots">${slots(['weapon', 'armor', 'accessory'])}</div>
            <div class="gear-portrait">
                <img src="./src/assets/archer-${normalizeLook(profile.look)}.png" width="76" height="76" alt="" draggable="false">
            </div>
            <div class="gear-side-slots">${slots(['head', 'boots', 'soul'])}</div>
        </div>
        <div class="gear-overview-stats" aria-label="현재 전투 능력치"><span>공격력 <strong>${formatStat('power', power, false)}</strong></span><span>최대 체력 <strong>${formatStat('hp', hp, false)}</strong></span></div>
    </section>`;
}
function forgeMaterials(items, selected) {
    const size = 4;
    const pages = Math.ceil(items.length / size);
    const page = Math.min(Math.max(0, menuState.donorPage), Math.max(0, pages - 1));
    return `<div class="inventory-list forge-list">${items
        .slice(page * size, page * size + size)
        .map((item) =>
            itemTile(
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
function fusionStatRows(rows, definition) {
    return `<ul class="forge-stat-rows">${rows
        .map(
            ({ id, from, to, capped }) =>
                `<li><span>${STAT[id].name}</span><span>${statText(id, from, definition)} → <strong>${statText(id, to, definition)}</strong> <b class="gain forge-gain">${formatStat(id, to - from)}${capped ? ' (상한)' : ''}</b></span></li>`,
        )
        .join('')}</ul>`;
}
function gearItemSummary(item, label, selected = false) {
    if (!item)
        return `<article class="gear-item-card gear-vacant"><small>${label}</small><b>미장착</b></article>`;
    const def = DEFINITIONS[item.defId];
    const rarity = RARITY[item.rarity];
    return `<article class="gear-item-card ${selected ? 'gear-candidate' : ''}" style="--item-tier:${rarity.color}">
        <small>${label}</small>
        <div>${iconMarkup(def.slot, rarity.color)}<span><b>${escapeHTML(def.name)}</b><small>${rarity.name} · ${item.tier}단계</small></span></div>
        <p>${STAT[def.base].name} <strong>${statText(def.base, item.stats[def.base].current, def)}</strong></p>
    </article>`;
}
const gearEffectiveStats = [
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
function gearComparisonStats(profile, selected) {
    const currentLoadout = getLoadout(profile);
    const before = computeProfile(currentLoadout);
    const after = computeProfile({
        ...currentLoadout,
        [DEFINITIONS[selected.defId].slot]: selected,
    });
    return gearEffectiveStats.map(([key, name, scale = 1, unit = '']) => {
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
function gearDeltaRows(profile, selected) {
    return gearComparisonStats(profile, selected)
        .filter(({ diff }) => diff)
        .map(({ name, from, to, unit, diff, gain }) => {
            const deltaUnit = unit === '%' ? '%p' : unit;
            const change = integerText(diff, { signed: true });
            const label =
                change === '0' ? (diff > 0 ? '소폭 증가' : '소폭 감소') : change + deltaUnit;
            return `<div class="gear-delta-row"><span>${name}</span><span>${integerText(from)}${unit} <span aria-hidden="true">→</span> <b>${integerText(to)}${unit}</b></span><strong class="${gain ? 'gain' : 'loss'}"><span class="entry-sr-only">${gain ? '개선' : '악화'}</span>${label}</strong></div>`;
        });
}
function gearComparison(profile, selected, alternatives) {
    const def = DEFINITIONS[selected.defId];
    const current = itemOf(profile, profile.equipped[def.slot]);
    const same = current?.id === selected.id;
    const changes = same ? [] : gearDeltaRows(profile, selected);
    const focusTitle = same ? '현재 장착' : '장착하면 이렇게 바뀌어요';
    const currentEffect = current ? DEFINITIONS[current.defId].effect : '없음';
    const changedEffect = currentEffect !== def.effect;
    return `<section class="panel gear-compare" aria-labelledby="gear-comparison-heading">
        <h2 id="gear-comparison-heading">${focusTitle}</h2>
        <div class="gear-compare-cards ${same ? 'gear-current-only' : ''}">${gearItemSummary(current, '장착 중')}${same ? '' : gearItemSummary(selected, '선택 장비', true)}</div>
        ${same && alternatives !== null ? `<p class="gear-hint">${alternatives ? '보관함에서 다른 장비를 고르면 바뀌는 수치만 보여줘요.' : '이 슬롯에 비교할 장비가 없어요. 레이드 보상에서 장비를 얻을 수 있어요.'}</p>` : ''}
        ${!same ? `<div class="gear-deltas" aria-label="장착 시 능력치 변화">${changes.join('') || '<p class="gear-hint">장착 후 달라지는 능력치가 없어요.</p>'}</div>` : ''}
        <details class="gear-effect"${changedEffect ? ' open' : ''}><summary>고유 효과${changedEffect ? ' 변화' : ''}</summary>
            ${changedEffect ? `<p>현재 · ${escapeHTML(currentEffect)}</p>` : ''}<p>${changedEffect ? '장착 후 · ' : ''}${escapeHTML(def.effect)}</p>
        </details>
    </section>`;
}
function hasFusionMaterials(profile) {
    const unequipped = new Map();
    for (const item of profile.items) {
        if (equipped(profile, item.id)) continue;
        const { slot } = DEFINITIONS[item.defId];
        unequipped.set(slot, (unequipped.get(slot) ?? 0) + 1);
    }
    return profile.items.some(
        (item) =>
            fusionSlots(item).remaining &&
            (unequipped.get(DEFINITIONS[item.defId].slot) ?? 0) >=
                (equipped(profile, item.id) ? 1 : 2),
    );
}
function gearActions(profile, selected, blocked) {
    if (!selected) return '';
    const def = DEFINITIONS[selected.defId];
    const same = equipped(profile, selected.id);
    const slots = fusionSlots(selected);
    const canForge =
        slots.remaining > 0 &&
        profile.items.some(
            (item) =>
                item.id !== selected.id &&
                DEFINITIONS[item.defId].slot === def.slot &&
                !equipped(profile, item.id) &&
                previewFusion(selected, item).length > 0,
        );
    const locked = profile.run || blocked;
    const hint = blocked
        ? '저장 상태가 바뀌었어요. 새로고침한 뒤 변경해 주세요.'
        : profile.run
          ? '진행 중인 레이드가 끝난 뒤 장비를 바꿀 수 있어요.'
          : !slots.remaining
            ? '합성 한도를 다 사용했어요.'
            : !canForge
              ? '합성하려면 같은 부위의 미장착 재료가 필요해요.'
              : '';
    return `<div class="gear-dock" aria-label="선택 장비 작업">${hint ? `<p>${hint}</p>` : ''}<div class="gear-dock-actions">
        <button type="button" ${same ? 'class="gear-worn" disabled' : 'class="primary"'} data-equip="${selected.id}" ${!same && locked ? 'disabled' : ''}>${same ? '장착 중' : `${escapeHTML(def.name)} 장착`}</button>
        <button type="button" data-forge-main="${selected.id}" ${locked || !canForge ? 'disabled' : ''}>합성 ${slots.used}/${slots.max}</button>
    </div></div>`;
}
function gearSelection(profile, selected) {
    if (!selected)
        return `<div class="gear-selection">
        <span><small>${SLOT[menuState.slot]}</small><b>미장착</b></span>
        <button type="button" data-gear-details="stats">능력치</button></div>`;
    const def = DEFINITIONS[selected.defId];
    const same = equipped(profile, selected.id);
    return `<div class="gear-selection">
        <span><small>${same ? '장착 중' : '선택 장비'}</small><b>${escapeHTML(def.name)}</b></span>
        <button type="button" id="gear-compare-title" data-gear-details="compare">${same ? '장비 상세' : '교체 비교'}</button>
        <button type="button" data-gear-details="stats">능력치</button>
    </div>`;
}
function gearInventory(profile, items, selected) {
    const rewards = new Set(gearOrigin() ? profile.lastResult.items : []);
    return `<section class="panel gear-bag" data-gear-slot="${menuState.slot}" aria-labelledby="gear-bag-title"><div class="gear-bag-head">
        <h2 id="gear-bag-title">${SLOT[menuState.slot]} 보관함</h2><small>${items.length}개</small></div>
        <div class="gear-bag-scroll" role="region" aria-label="보유 장비 목록" tabindex="0"><div class="inventory-list">${
            items.length
                ? items
                      .map((item) =>
                          itemTile(
                              item,
                              `data-item="${item.id}" aria-pressed="${selected?.id === item.id}"`,
                              selected?.id === item.id,
                              equipped(profile, item.id)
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
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
function syncDemo() {
    if (demoFrame) {
        demoFrame.remove();
        demoFrame = null;
    }
    if (
        routeNow() !== '/' ||
        pendingEntry !== null ||
        document.hidden ||
        query.get('preview') === '0' ||
        reducedMotion.matches
    )
        return;
    const hero = document.getElementById('home-hero');
    if (!hero) return;
    const u = new URL(location.href);
    u.search = '?preview=1&clean=1';
    u.searchParams.set('tier', hero.dataset.tier);
    u.searchParams.set('look', hero.dataset.look);
    u.hash = '';
    demoFrame = document.createElement('iframe');
    demoFrame.title = '소울모리 전투 자동 시연';
    demoFrame.tabIndex = -1;
    demoFrame.setAttribute('aria-hidden', 'true');
    demoFrame.src = u.href;
    demoFrame.style.visibility = 'hidden';
    hero.prepend(demoFrame);
}
function renderMenu() {
    if (appMode !== 'menu') return;
    setMenuVisible();
    let path = routeNow();
    if (!homeRoutes.has(path)) {
        path = '/';
        history.replaceState(null, '', '#/');
    }
    if (!save || saveFailure) {
        shellHead.hidden = false;
        shellContent.className = 'app-content';
        shellContent.innerHTML = `<div class="page"><div class="error-box">저장 데이터를 열 수 없습니다. 기존 기록은 덮어쓰지 않았습니다.<br>${escapeHTML(saveFailure?.message || '저장소 초기화 실패')}</div><button type="button" data-reload>다시 불러오기</button></div>`;
        return;
    }
    const p = current();
    const blocked = changedElsewhere || pendingEntry !== null;
    const { nextTier, completed } = getStageProgress(p);
    const title = {
        '/': 'SOULMORI',
        '/dungeons': '스테이지 선택',
        '/equipment': '장비',
        '/forge': '장비 합성',
        '/result': '전투 결과',
    }[path];
    shellHead.hidden = path === '/';
    document.getElementById('app-title').textContent = title;
    shellContent.className =
        'app-content' +
        (path === '/' ? ' home' : ['/equipment', '/forge'].includes(path) ? ' gear-route' : '');
    if (path === '/') {
        shellContent.innerHTML = raidEntryHome({
            look: p.look,
            guest: escapeHTML(guestLabel()),
            version: VERSION,
            nextTier,
            completed,
            totalClears: p.clears.reduce((total, count) => total + count, 0),
            canForge: hasFusionMaterials(p),
            blocked: changedElsewhere,
        });
        if (pendingEntry) setEntryFeedback(shellContent, true);
        syncInstallButton();
        syncDemo();
        return;
    }
    if (demoFrame) {
        demoFrame.remove();
        demoFrame = null;
    }
    const returnActions =
        path === '/equipment' || path === '/forge' ? gearReturnActions(blocked) : '';
    if (path === '/dungeons') {
        const replayable = nextTier - 1;
        if (!replayable) {
            shellContent.innerHTML = `<div class="page"><section class="panel replay-empty" aria-labelledby="replay-title"><span aria-hidden="true">◇</span><h2 id="replay-title" tabindex="-1">아직 다시 도전할 보스가 없어요</h2><p>첫 번째 보스를 정복하면 여기서 다시 만날 수 있어요.</p><button type="button" class="primary" data-play data-entry-action ${changedElsewhere ? 'disabled' : ''}><span data-entry-label>게임 시작</span></button><span class="entry-sr-only" data-entry-live role="status"></span></section></div>`;
            return;
        }
        const t = tierInfo(Math.min(menuState.tier ?? replayable, replayable));
        menuState.tier = t.tier;
        const form = bossForTier(t.tier).form;
        const opener = expeditionPattern(form, 0, false, false) ?? 'BOLT';
        const pattern = createCombatRules(t.tier).bossPatterns[opener];
        const options = p.clears
            .slice(0, replayable)
            .map((count, index) => {
                const stage = tierInfo(index + 1);
                return `<button type="button" class="tier ${t.tier === stage.tier ? 'selected' : ''}" data-tier="${stage.tier}" aria-pressed="${t.tier === stage.tier}"><span class="stage-mark" aria-hidden="true">${bossPortrait(stage.tier)}</span><span class="stage-name"><b>${stage.tier}단계</b><small>${bossForTier(stage.tier).name}</small></span><strong>✓ 정복 ${count}회</strong></button>`;
            })
            .join('');
        shellContent.innerHTML = `<div class="page replay-page"><div class="page-title"><h2 id="replay-title" tabindex="-1">다시 도전할 보스</h2></div><p class="helptext">선택한 스테이지로 입장하며 정복 기록은 유지돼요.</p><div class="dungeon-layout"><div class="panel"><h3 class="section-label">정복한 스테이지</h3><div class="dungeon-grid" role="group" aria-label="정복한 스테이지">${options}</div></div><section class="panel replay-detail" aria-labelledby="replay-boss"><div class="boss-preview"><span class="replay-boss-emblem">${bossPortrait(t.tier)}</span><div><h3 id="replay-boss">${bossForTier(t.tier).name}</h3><p>${t.tier}단계 · 보스 장비 ${LOOT.count}개 드롭 · 전장 루팅</p></div></div><button type="button" class="primary wide" data-enter="${t.tier}" data-entry-action ${blocked ? 'disabled' : ''}><span data-entry-label>${t.tier}단계 다시 도전</span></button><span class="entry-sr-only" data-entry-live role="status"></span><details class="boss-facts"><summary>보스 상세</summary><div class="info-rows"><div class="info-row"><span>체력</span><b>${t.hp.toLocaleString('ko-KR')}</b></div><div class="info-row"><span>${pattern.name} 피해</span><b>${Math.round(pattern.damage * t.scale)}</b></div><div class="info-row"><span>방어력</span><b>${t.armor}</b></div><div class="info-row"><span>무기 공격력 드롭</span><b>${t.attackMin} ~ ${t.attackMax}</b></div></div></details></section></div></div>`;
    } else if (path === '/equipment') {
        const origin = gearOrigin();
        const rewardItems = origin
            ? p.lastResult.items.map((id) => itemOf(p, id)).filter(Boolean)
            : [];
        const firstReward =
            origin && menuState.rewardSelectionApplied !== origin.raidResultId
                ? (rewardItems.find((item) => equipped(p, item.id)) ?? rewardItems[0])
                : null;
        if (origin) menuState.rewardSelectionApplied = origin.raidResultId;
        if (firstReward) {
            menuState.item = firstReward.id;
            menuState.slot = DEFINITIONS[firstReward.defId].slot;
        }
        const rewardOrder = new Map(rewardItems.map((item, index) => [item.id, index]));
        const list = p.items
            .filter((item) => DEFINITIONS[item.defId].slot === menuState.slot)
            .sort(
                (a, b) =>
                    Number(equipped(p, b.id)) - Number(equipped(p, a.id)) ||
                    (rewardOrder.get(a.id) ?? Infinity) - (rewardOrder.get(b.id) ?? Infinity) ||
                    b.rarity - a.rarity ||
                    b.tier - a.tier ||
                    Number(b.id.slice(1)) - Number(a.id.slice(1)),
            );
        const item =
            list.find((item) => item.id === menuState.item) ??
            itemOf(p, p.equipped[menuState.slot]) ??
            list[0] ??
            null;
        menuState.item = item?.id ?? null;
        const previousBag = shellContent.querySelector('.gear-bag-scroll');
        const sameBag = previousBag?.closest('.gear-bag').dataset.gearSlot === menuState.slot;
        const scrollTop = firstReward || !sameBag ? 0 : previousBag.scrollTop;
        shellContent.innerHTML = `<div class="page gear-page">
            ${gearOverview(p)}
            ${gearSelection(p, item)}
            ${gearInventory(p, list, item)}
            <div class="gear-footer">${gearActions(p, item, blocked)}${returnActions}</div>
        </div>`;
        const bag = shellContent.querySelector('.gear-bag-scroll');
        bag.scrollTop = scrollTop;
        const selectedTile = bag.querySelector('[aria-pressed="true"]');
        if (selectedTile) {
            const viewport = bag.getBoundingClientRect();
            const tile = selectedTile.getBoundingClientRect();
            if (tile.top < viewport.top || tile.height >= viewport.height)
                bag.scrollTop += tile.top - viewport.top;
            else if (tile.bottom > viewport.bottom) bag.scrollTop += tile.bottom - viewport.bottom;
        }
    } else if (path === '/forge') {
        const m =
            itemOf(p, menuState.main) ??
            itemOf(p, p.equipped[menuState.slot]) ??
            p.items.find((item) => DEFINITIONS[item.defId].slot === menuState.slot);
        const back = '<button type="button" data-nav="/equipment">장비로</button>';
        if (!m) {
            shellContent.innerHTML = `<div class="page forge-page">${slotStrip()}<div class="forge-empty-state" role="status"><b>합성할 ${SLOT[menuState.slot]}가 없어요</b><p>던전에서 장비를 주운 뒤 다시 와 주세요.</p></div><div class="forge-footer">${back}${returnActions}</div></div>`;
            return;
        }
        menuState.main = m.id;
        const def = DEFINITIONS[m.defId];
        const rarity = RARITY[m.rarity];
        menuState.slot = def.slot;
        const eligible = p.items.filter(
            (item) =>
                DEFINITIONS[item.defId].slot === def.slot &&
                item.id !== m.id &&
                !equipped(p, item.id),
        );
        const d = eligible.find((item) => item.id === menuState.donor);
        menuState.donor = d?.id ?? null;
        const slots = fusionSlots(m);
        const rows = previewFusion(m, d);
        const possible = slots.remaining > 0 && rows.length > 0;
        const completed = menuState.forgeResult;
        const showMaterials = slots.remaining > 0 && eligible.length > 0;
        const list = shellContent.querySelector('.forge-list');
        const scrollTop =
            list?.dataset.main === m.id && list.dataset.page === String(menuState.donorPage)
                ? list.scrollTop
                : 0;
        const materials = showMaterials
            ? `<section class="panel forge-materials" aria-labelledby="forge-material-title"><div class="forge-section-heading"><h2 id="forge-material-title">1. 재료 고르기</h2><small>${eligible.length}개</small></div><p class="helptext">같은 부위의 미장착 장비만 쓸 수 있어요.</p>${forgeMaterials(eligible, d?.id)}</section>`
            : `<div class="forge-empty-state" role="status"><b>${slots.remaining ? '쓸 수 있는 재료가 없어요' : '합성 한도를 다 썼어요'}</b><p>${slots.remaining ? '같은 부위의 미장착 장비가 하나 더 필요해요.' : '다른 장비를 골라 주세요.'}</p></div>`;
        const result =
            d || completed
                ? `<section class="panel forge-panel${completed ? ' forge-result' : ''}" aria-labelledby="forge-result-title" tabindex="-1"><div class="forge-section-heading"><h2 id="forge-result-title">${completed ? '✓ 합성 완료' : '2. 합성 결과'}</h2>${completed ? '<small>재료 1개 사용</small>' : `<button type="button" data-clear-donor>선택 해제</button>`}</div>
            ${d ? `<p class="forge-consumed-name">${escapeHTML(DEFINITIONS[d.defId].name)} 1개 소모</p>` : ''}
            ${completed || rows.length ? fusionStatRows(completed || rows, def) : '<p class="helptext">오르는 스탯이 없어 재료를 소모하지 않아요.</p>'}</section>`
                : '';
        const label = !slots.remaining
            ? '합성 한도 도달'
            : !eligible.length
              ? '재료 없음'
              : !d
                ? '재료를 골라 주세요'
                : possible
                  ? '합성 확인'
                  : '오르는 스탯 없음';
        shellContent.innerHTML = `<div class="page forge-page">${slotStrip()}
        <div class="panel forge-target">${iconMarkup(def.slot, rarity.color)}<div><small>유지할 장비 · 합성 ${slots.used}/${slots.max}</small><strong style="color:${rarity.color}">${escapeHTML(def.name)}</strong></div>${back}</div>
        ${materials}${result}<div class="forge-footer"><button type="button" data-confirm-forge ${possible && !p.run && !blocked ? 'class="primary"' : 'disabled'}>${label}</button>${returnActions}</div></div>`;
        const nextList = shellContent.querySelector('.forge-list');
        if (nextList) {
            nextList.dataset.main = m.id;
            nextList.dataset.page = menuState.donorPage;
            nextList.scrollTop = scrollTop;
        }
    } else {
        const r = p.lastResult;
        const action = r ? resultRaidAction(r.status, r.tier) : null;
        shellContent.innerHTML = `<div class="page result-page"><div class="page-title"><h2>${r ? (r.status === 'cleared' ? '던전 정복!' : r.status === 'failed' ? '던전 실패' : '도전 종료') : '전투 기록 없음'}</h2><small>${r ? `${r.tier}단계` : ''}</small></div>${
            r
                ? `<div class="panel"><p class="helptext">보스 체력 감소 ${r.damage}% · 영혼 ${r.souls}마리</p><h3 class="section-label">${r.status === 'cleared' ? `장비 ${r.items.length}개 획득 · 저장 완료` : '전투 결과 저장 완료'}</h3><div class="result-items">${
                      r.items
                          .map((id) => itemOf(p, id))
                          .filter(Boolean)
                          .map(rewardTile)
                          .join('') || '<div class="empty">획득 장비 없음</div>'
                  }</div></div>`
                : ''
        }<div class="result-buttons"><button type="button" class="primary" ${action ? `data-enter="${action.tier}"` : 'data-play'} data-entry-action ${blocked ? 'disabled' : ''}><span data-entry-label>${action?.label ?? '게임 시작'}</span></button><span class="entry-sr-only" data-entry-live role="status"></span><button type="button" data-nav="/equipment">장비</button><button type="button" data-nav="/">메인으로</button></div></div>`;
    }
}
async function prepareNewRaid(tier, previousRun, previousChannel) {
    const from = routeNow();
    const request = pendingEntry;
    const { mode } = await resolveRaidEntry({
        healthUrl,
        requireOnline: previousRun?.mode === 'online',
    });
    if (routeNow() !== from || pendingEntry !== request) return null;
    // Resume an unfinished local attempt only while no shared raid is available.
    if (mode === 'local' && previousRun?.mode === 'local' && previousRun.tier === tier)
        return previousRun;
    const run = await mutate((p) =>
        beginProgressionRun(p, tier, mode, { id: previousRun?.id, channel: previousChannel }),
    );
    if (previousRun?.mode === 'online') removeRaidSession(previousRun.id);
    return run;
}

async function replaceActiveOnlineRun(previousChannel) {
    loadingEl.textContent = '레이드에 연결하는 중…';
    const run = await prepareNewRaid(activeRun.tier, activeRun, previousChannel);
    if (run) routeTo('/raid/' + run.id, true);
}
async function startAttempt(tier) {
    if (pendingEntry) return;
    const request = Symbol('raid-entry');
    pendingEntry = request;
    const hadDemo = Boolean(demoFrame);
    // The static hero remains on screen, but no second arena renders during entry.
    if (hadDemo) syncDemo();
    const usesInlineStatus = appMode === 'menu' && setEntryFeedback(shellContent, true);
    if (!usesInlineStatus) showStatus('레이드에 연결하는 중…', true);
    try {
        const previousRun = current().run;
        const targetTier = tier ?? getStageProgress(current()).nextTier;
        const run =
            previousRun?.tier === targetTier && previousRun.mode === 'online'
                ? previousRun
                : await prepareNewRaid(targetTier, previousRun);
        if (run && pendingEntry === request) routeTo('/raid/' + run.id, appMode === 'raid');
    } catch (error) {
        if (pendingEntry === request) throw error;
    } finally {
        if (pendingEntry === request) {
            pendingEntry = null;
            if (usesInlineStatus) setEntryFeedback(shellContent, false);
            else shellStatus.hidden = true;
            if (hadDemo && routeNow() === '/') syncDemo();
        }
    }
}
function confirmForge() {
    const m = itemOf(current(), menuState.main),
        d = itemOf(current(), menuState.donor);
    if (!m || !d) return;
    const { remaining } = fusionSlots(m);
    const rows = previewFusion(m, d);
    if (!remaining || !rows.length || equipped(current(), d.id)) return;
    const dialog = document.getElementById('forge-confirm');
    dialog.querySelector('p').textContent =
        `${DEFINITIONS[d.defId].name} 1개를 소모해요. 남은 합성 횟수 ${remaining} → ${remaining - 1}회.`;
    dialog.querySelector('.forge-confirm-stats').innerHTML = fusionStatRows(
        rows,
        DEFINITIONS[m.defId],
    );
    dialogReturnFocus = document.activeElement;
    dialog.showModal();
}
const gearDialog = document.getElementById('gear-details');
// Complete any isolation reload before the menu can start or resume a raid.
const reloadingForIsolation =
    pwa && appMode === 'menu' && save && !saveFailure && (await preparePwaIsolationReload())?.();
if (appMode === 'menu' && !reloadingForIsolation) {
    document.getElementById('app-home').onclick = () => routeTo('/');
    shellContent.addEventListener('click', async (ev) => {
        const b = ev.target.closest('button');
        if (!b || b.disabled || busy || pendingEntry) return;
        try {
            if (b.hasAttribute('data-reload')) {
                location.reload();
                return;
            }
            if (b.hasAttribute('data-install-app')) {
                if (pwa?.installable) {
                    b.disabled = true;
                    try {
                        await pwa.install();
                    } finally {
                        b.disabled = false;
                        syncInstallButton();
                    }
                } else if (appleMobile) {
                    document.getElementById('install-help').showModal();
                }
                return;
            }
            if (b.hasAttribute('data-archer-picker')) {
                openArcherPicker({
                    selected: current().look,
                    async onSelect(id) {
                        if (pendingEntry || routeNow() !== '/') return false;
                        try {
                            await mutate((p) => {
                                p.look = normalizeLook(id);
                            });
                            renderMenu();
                            return true;
                        } catch (error) {
                            showStatus(error.message, true);
                            return false;
                        }
                    },
                });
                return;
            }
            if (b.hasAttribute('data-guest-edit')) {
                const guestDialog = document.getElementById('guest-confirm');
                const field = document.getElementById('guest-nickname');
                field.value = guestProfile.get().nickname;
                field.setCustomValidity('');
                dialogReturnFocus = b;
                guestDialog.showModal();
                return;
            }
            if (b.dataset.nav) {
                if (b.dataset.nav === '/dungeons') menuState.tier = null;
                if (b.dataset.nav === '/equipment' && routeNow() === '/forge') {
                    menuState.item = menuState.main;
                }
                const path = b.dataset.nav;
                const from = routeNow();
                const state = ['/equipment', '/forge'].includes(path)
                    ? from === '/result' && current().lastResult
                        ? { raidResultId: current().lastResult.id }
                        : ['/equipment', '/forge'].includes(from)
                          ? gearOrigin()
                          : null
                    : null;
                routeTo(path, false, state);
                return;
            }
            if (b.hasAttribute('data-play')) {
                await startAttempt();
                return;
            }
            if (b.dataset.tier) {
                menuState.tier = Number(b.dataset.tier);
                renderMenu();
                shellContent.querySelector(`[data-tier="${menuState.tier}"]`)?.focus();
                return;
            }
            if (b.dataset.enter) {
                await startAttempt(Number(b.dataset.enter));
                return;
            }
            if (b.dataset.slot) {
                menuState.slot = b.dataset.slot;
                menuState.donorPage = 0;
                menuState.item = menuState.main = current().equipped[b.dataset.slot];
                menuState.donor = null;
                menuState.forgeResult = null;
                renderMenu();
                shellContent
                    .querySelector(`[data-slot="${menuState.slot}"]`)
                    ?.focus({ preventScroll: true });
                return;
            }
            if (b.dataset.gearDetails) {
                const profile = current();
                const selected = itemOf(profile, menuState.item);
                const compare = b.dataset.gearDetails === 'compare' && selected;
                gearDialog.querySelector('h3').textContent = compare
                    ? '장비 상세 및 비교'
                    : '현재 능력치';
                gearDialog.querySelector('.gear-dialog-scroll').innerHTML = compare
                    ? gearComparison(
                          profile,
                          selected,
                          profile.items.some(
                              (item) =>
                                  item.id !== selected.id &&
                                  DEFINITIONS[item.defId].slot === menuState.slot,
                          ),
                      )
                    : statsStrip();
                dialogReturnFocus = b;
                gearDialog.showModal();
                return;
            }
            if (b.dataset.item) {
                menuState.item = b.dataset.item;
                renderMenu();
                shellContent
                    .querySelector(`[data-item="${menuState.item}"]`)
                    ?.focus({ preventScroll: true });
                return;
            }
            if (b.dataset.donorPage) {
                menuState.donorPage = Number(b.dataset.donorPage);
                renderMenu();
                shellContent.querySelector('[data-donor]')?.focus({ preventScroll: true });
                return;
            }
            if (b.dataset.equip) {
                await mutate((p) => equipItem(p, b.dataset.equip));
                showStatus('장착 완료');
                renderMenu();
                document.getElementById('gear-compare-title')?.focus({ preventScroll: true });
                return;
            }
            if (b.dataset.forgeMain) {
                menuState.main = b.dataset.forgeMain;
                menuState.donor = null;
                menuState.donorPage = 0;
                menuState.forgeResult = null;
                routeTo('/forge', false, gearOrigin());
                return;
            }
            if (b.dataset.donor) {
                menuState.donor = menuState.donor === b.dataset.donor ? null : b.dataset.donor;
                menuState.forgeResult = null;
                renderMenu();
                const tile = shellContent.querySelector(`[data-donor="${b.dataset.donor}"]`);
                tile?.focus({ preventScroll: true });
                tile?.scrollIntoView({ block: 'nearest' });
                return;
            }
            if (b.hasAttribute('data-clear-donor')) {
                const previous = menuState.donor;
                menuState.donor = null;
                renderMenu();
                shellContent
                    .querySelector(`[data-donor="${previous}"]`)
                    ?.focus({ preventScroll: true });
                return;
            }
            if (b.hasAttribute('data-confirm-forge')) confirmForge();
        } catch (e) {
            showStatus(e.message, true);
        }
    });
    const guestDialog = document.getElementById('guest-confirm');
    const nicknameField = document.getElementById('guest-nickname');
    nicknameField.oninput = () => nicknameField.setCustomValidity('');
    guestDialog.querySelector('[data-cancel]').onclick = () => guestDialog.close();
    guestDialog.addEventListener('close', () => dialogReturnFocus?.focus());
    guestDialog.querySelector('form').onsubmit = (event) => {
        event.preventDefault();
        try {
            guestProfile.setNickname(nicknameField.value);
        } catch {
            nicknameField.setCustomValidity('닉네임 형식을 확인해 주세요.');
            nicknameField.reportValidity();
            return;
        }
        const label = document.getElementById('guest-label');
        if (label) label.textContent = guestLabel();
        guestDialog.close();
    };
    const dialog = document.getElementById('forge-confirm');
    dialog.querySelector('[data-cancel]').onclick = () => dialog.close();
    dialog.addEventListener('close', () => dialogReturnFocus?.focus());
    dialog.querySelector('[data-commit]').onclick = async () => {
        if (busy) return;
        const button = dialog.querySelector('[data-commit]');
        button.disabled = true;
        try {
            const rows = await mutate((p) => fuseItem(p, menuState.main, menuState.donor));
            dialog.close();
            menuState.forgeResult = rows;
            menuState.donor = null;
            menuState.donorPage = 0;
            renderMenu();
            shellContent.querySelector('.forge-result')?.focus({ preventScroll: true });
            showStatus('합성 완료 · 재료 1개 소모');
        } catch (e) {
            dialog.close();
            showStatus(e.message, true);
        } finally {
            button.disabled = false;
        }
    };
    window.addEventListener('message', (event) => {
        if (!demoFrame || event.source !== demoFrame.contentWindow) return;
        if (event.data?.type === 'soulmori-demo-ready') demoFrame.style.visibility = 'visible';
        else if (event.data?.type === 'soulmori-demo-loading')
            demoFrame.style.visibility = 'hidden';
        else if (event.data?.type === 'soulmori-demo-failed') {
            demoFrame.remove();
            demoFrame = null;
        }
    });
    document.addEventListener('visibilitychange', syncDemo);
    reducedMotion.addEventListener('change', syncDemo);
    renderMenu();
    if (routeNow() === '/' && matchMedia('(pointer: fine)').matches) focusMenuHeading('/');
}
if (!laboratory && !reloadingForIsolation) {
    gearDialog.addEventListener('close', () => dialogReturnFocus?.focus({ preventScroll: true }));
    const rewardRoot =
        appMode === 'raid' ? document.getElementById('raid-reward-items') : shellContent;
    rewardRoot.addEventListener('click', (event) => {
        const tile = event.target.closest('[data-reward]');
        if (tile && !busy && !pendingEntry) showRewardComparison(tile);
    });
    window.addEventListener('hashchange', () => {
        const dialog = document.getElementById('forge-confirm');
        if (dialog.open) dialog.close();
        if (gearDialog.open) gearDialog.close();
        const guestDialog = document.getElementById('guest-confirm');
        if (guestDialog.open) guestDialog.close();
        const match = raidRoute(routeNow());
        if (appMode === 'menu' && !match) {
            // A late probe must not launch a raid or clear the new screen's own pending state.
            pendingEntry = null;
            renderMenu();
            focusMenuHeading(routeNow());
        } else {
            location.reload();
        }
    });
}
let raidLootWrites = Promise.resolve();
function saveFieldLoot(details) {
    if (!activeRun) return;
    const write = raidLootWrites.then(() => {
        if (changedElsewhere) return;
        return save.update((p) => {
            if (!collectFieldLoot(p, activeRun.id, details)) return false;
        });
    });
    raidLootWrites = write.catch((error) => {
        if (error.kind === 'conflict') changedElsewhere = true;
    });
}
async function completeProductRaid(status, details) {
    if (!activeRun) return null;
    await raidLootWrites;
    if (changedElsewhere) throw Error('다른 탭에서 저장이 변경되어 보상을 확정할 수 없습니다.');
    let result;
    try {
        await save.update((p) => {
            result = settleRun(p, activeRun.id, status, details);
            if (!result) return false;
        });
    } catch (e) {
        if (e.kind === 'conflict') changedElsewhere = true;
        throw e;
    }
    if (!result && save.data.lastResult?.id === activeRun.id) return save.data.lastResult;
    if (!result) throw Error('이미 종료된 도전입니다.');
    if (activeRun.mode === 'online') removeRaidSession(activeRun.id);
    return result;
}
function resultRaidAction(outcome, playedTier = dungeonTier) {
    const { nextTier } = getStageProgress(current());
    const tier = outcome === 'failed' ? Math.min(playedTier, nextTier) : nextTier;
    const label = tier === playedTier ? `${tier}단계 다시 도전` : `다음 도전 · ${tier}단계`;
    return { tier, label };
}
async function retryProductRaid(outcome) {
    await startAttempt(resultRaidAction(outcome).tier);
}

async function launchRaid() {
    if (activeRun?.mode === 'online') {
        if (activeRun.version !== RAID_COMPATIBILITY.version) {
            await replaceActiveOnlineRun();
            return;
        }
        if (!healthUrl) throw new RaidJoinError('온라인 서버 설정을 확인하지 못했어요.');
    }
    try {
        const { mountRaid } = await import('./raid/mount-raid.js');
        await mountRaid({
            firstRaid: Boolean(activeRun && !save.data.clears.some(Boolean)),
            rehearsal,
            launchSeed,
            launchProfile,
            dungeonTier,
            activeRun,
            onlineConfig:
                activeRun?.mode === 'online' ? { healthUrl, guest: guestProfile.get() } : null,
            preview,
            appMode,
            routeTo,
            completeProductRaid,
            saveFieldLoot,
            retryProductRaid,
            resultRaidAction,
            showStatus,
            readonlyTile: rewardTile,
            getItem: (id) => itemOf(save.data, id),
            reloadAfterConflict: async () => {
                if (changedElsewhere) {
                    await save.load();
                    changedElsewhere = false;
                }
            },
        });
    } catch (error) {
        if (!(error instanceof RaidSessionInvalidError)) throw error;
        await replaceActiveOnlineRun(error.channel);
    }
}

try {
    if (appMode !== 'menu') await launchRaid();
} catch (error) {
    if (!(error instanceof RaidJoinError)) console.error(error);
    if (preview) {
        if (parent !== window) parent.postMessage({ type: 'soulmori-demo-failed' }, '*');
    } else {
        loadingEl.hidden = false;
        const recovery = document.createElement('div');
        recovery.className = 'raid-load-recovery';
        const message = document.createElement('div');
        message.setAttribute('role', 'status');
        message.textContent =
            error instanceof RaidJoinError ? error.message : '게임 실행 오류: ' + error.message;
        const back = document.createElement('button');
        back.type = 'button';
        back.className = 'load-back';
        back.textContent = '메인으로 돌아가기';
        back.onclick = () => routeTo('/');
        recovery.append(message, back);
        loadingEl.replaceChildren(recovery);
    }
}

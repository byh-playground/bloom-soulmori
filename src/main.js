import { preparePwaIsolationReload, registerPwa } from './vendor/gamekit/pwa.js';
import { SeededPRNG } from './vendor/gamekit/deterministic.js';
import { createGuestProfile, formatGuestDisplayTag } from './vendor/gamekit/transport.js';
import { RaidJoinError, resolveRaidEntry } from './raid/entry.js';
import { raidEntryHome, setEntryFeedback } from './ui/raid-entry-screen.js';
import { VERSION } from './version.js';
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
    inheritance,
    inheritItem,
    beginProgressionRun,
    replaceOnlineRun,
    getStageProgress,
    settleRun,
    computeProfile,
    formatStat,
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
const iconPaths = {
    weapon: '<path d="M10 3Q34 16 10 29M10 3V29M8 16H30M25 12L30 16L25 20"/>',
    head: '<path d="M6 25V14C6 2 26 2 26 14V25H20V17H12V25Z"/>',
    armor: '<path d="M10 5L3 10L6 18L11 15V28H23V15L28 18L31 10L24 5L17 9Z"/>',
    boots: '<path d="M8 3H19V17L28 22V28H7Z"/>',
    accessory: '<circle cx="16" cy="19" r="10"/><path d="M9 9L13 3H21L25 9L17 15Z"/>',
    soul: '<path d="M16 2L28 13L22 27L16 30L10 27L4 13Z M16 2V30M4 13H28"/>',
};
function iconMarkup(slot, color = '#dbc78e') {
    return `<span class="slot-icon"><svg viewBox="0 0 34 34" fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${iconPaths[slot]}</svg></span>`;
}
const bossEmblem =
    '<svg viewBox="0 0 120 100" fill="none" aria-hidden="true"><path d="M45 11H75V33H45Z" fill="#a8b3a0"/><path d="M50 21H56V25H50ZM64 21H70V25H64Z" fill="#b3e9e8"/><path d="M33 34H87V72H33Z" fill="#778d7a"/><path d="M48 42H72V62H48Z" fill="#51bdd0"/><path d="M15 36H32V77H15ZM88 36H105V77H88Z" fill="#a9a681"/><path d="M37 72H55V93H37ZM65 72H83V93H65Z" fill="#526958"/><path d="M28 34H92V40H28Z" fill="#d3b66a"/></svg>';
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
const launchProfile = computeProfile(activeRun ? activeRun.loadout : getLoadout(defaultProfile(1)));
const dungeonTier = activeRun?.tier || 1;
const launchSeed = activeRun?.seed || 1209;

let menuState = {
    tier: null,
    slot: 'weapon',
    item: null,
    page: 0,
    main: null,
    donor: null,
    donorPage: 0,
    forgeResult: null,
};
let busy = false,
    entryPending = false,
    statusTimer = 0,
    demoFrame = null,
    dialogReturnFocus = null;
function showStatus(text, persistent = false) {
    shellStatus.textContent = text;
    shellStatus.hidden = false;
    clearTimeout(statusTimer);
    if (!persistent) statusTimer = setTimeout(() => (shellStatus.hidden = true), 3000);
}
function routeTo(path, replace = false) {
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
        history.replaceState(null, '', '#' + path);
        if (appMode === 'menu' && !raidRoute(path)) renderMenu();
        else location.reload();
    } else location.hash = path;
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
function itemTile(i, action, selected = false, extra = '') {
    const d = DEFINITIONS[i.defId],
        r = RARITY[i.rarity],
        base = i.stats[d.base];
    return `<button type="button" class="item-tile${selected ? ' selected' : ''}" ${action} style="border-color:${selected ? '#e9cd8a' : r.color + '77'}">${iconMarkup(d.slot, r.color)}<span class="tile-text"><b style="color:${r.color}">${escapeHTML(d.name)}</b><small>${r.name} · ${i.tier}단계 · ${STAT[d.base].name} ${statText(d.base, base.current, d)}</small>${extra}</span></button>`;
}
function readonlyTile(i) {
    const d = DEFINITIONS[i.defId],
        r = RARITY[i.rarity];
    return `<div class="item-tile" style="border-color:${r.color}77">${iconMarkup(d.slot, r.color)}<span class="tile-text"><b style="color:${r.color}">${d.name}</b><small>${r.name} · ${i.tier}단계 · ${STAT[d.base].name} ${statText(d.base, i.stats[d.base].current, d)} · 옵션 ${i.rarity}개</small></span></div>`;
}
function statsStrip() {
    const x = computeProfile(getLoadout(current()));
    return `<div class="stats-strip">${[
        ['공격력', x.power],
        ['최대 체력', x.hp],
        ['공격 횟수/초', x.rate],
        ['회수 반경', x.pickup],
    ]
        .map(
            ([n, v]) =>
                `<div class="stat-box"><small>${n}</small><b>${Number(v.toFixed(2))}</b></div>`,
        )
        .join('')}</div>`;
}
function slotStrip() {
    const p = current();
    return `<div class="slot-grid">${Object.keys(SLOT)
        .map((slot) => {
            const i = itemOf(p, p.equipped[slot]),
                d = DEFINITIONS[i.defId],
                r = RARITY[i.rarity];
            return `<button type="button" data-slot="${slot}" class="slot-btn ${menuState.slot === slot ? 'selected' : ''}" aria-pressed="${menuState.slot === slot}">${iconMarkup(slot, r.color)}<span class="slot-name">${SLOT[slot]}</span><span class="slot-item" style="color:${r.color}">${d.name}</span></button>`;
        })
        .join('')}</div>`;
}
function pageItems(items, page, action, selected, includeEquipped = false) {
    const size = 4,
        pages = Math.max(1, Math.ceil(items.length / size));
    page = Math.max(0, Math.min(page, pages - 1));
    return `<div class="inventory-list">${
        items
            .slice(page * size, page * size + size)
            .map((i) =>
                itemTile(
                    i,
                    `data-${action}="${i.id}"`,
                    i.id === selected,
                    includeEquipped && equipped(current(), i.id)
                        ? '<span class="equipped-tag">장착 중</span>'
                        : '',
                ),
            )
            .join('') || '<div class="empty" style="grid-column:1/-1">보유 장비가 없습니다.</div>'
    }</div><div class="paging"><button type="button" data-page-action="${action}" data-page="${page - 1}" ${page === 0 ? 'disabled' : ''} aria-label="이전 페이지">‹</button><span>${page + 1} / ${pages} · ${items.length}개</span><button type="button" data-page-action="${action}" data-page="${page + 1}" ${page + 1 >= pages ? 'disabled' : ''} aria-label="다음 페이지">›</button></div>`;
}
function itemDetail(i) {
    if (!i) return '<div class="empty">장비를 선택하세요.</div>';
    const d = DEFINITIONS[i.defId],
        r = RARITY[i.rarity],
        p = current(),
        w = itemOf(p, p.equipped[d.slot]);
    const ids = [...new Set([...Object.keys(i.stats), ...Object.keys(w.stats)])];
    return `<div class="item-title">${iconMarkup(d.slot, r.color)}<div><h3 style="color:${r.color}">${d.name}</h3><p>${r.name} · ${SLOT[d.slot]} · ${i.tier}단계 ${equipped(p, i.id) ? ' · 장착 중' : ''}</p></div></div><table class="stat-table"><thead><tr><th>능력치</th><th>현재 장착</th><th>선택 장비</th></tr></thead><tbody>${ids
        .map((k) => {
            const a = w.stats[k]?.current,
                b = i.stats[k]?.current;
            return `<tr><td>${STAT[k].name}</td><td>${a === undefined ? '—' : statText(k, a, DEFINITIONS[w.defId])}</td><td class="${(b ?? 0) > (a ?? 0) ? 'gain' : (b ?? 0) < (a ?? 0) ? 'loss' : ''}">${b === undefined ? '—' : statText(k, b, d)}</td></tr>`;
        })
        .join(
            '',
        )}</tbody></table><div class="effect-line">고유 효과 · ${d.effect}${w.id !== i.id ? `<br><small>현재: ${DEFINITIONS[w.defId].effect}</small>` : ''}</div><div class="detail-actions"><button type="button" class="primary" data-equip="${i.id}" ${equipped(p, i.id) || p.run || changedElsewhere ? 'disabled' : ''}>${equipped(p, i.id) ? '장착 중' : '장착하기'}</button><button type="button" data-forge-main="${i.id}" ${p.run || changedElsewhere ? 'disabled' : ''}>계승 강화</button></div>`;
}
function syncDemo() {
    if (demoFrame) {
        demoFrame.remove();
        demoFrame = null;
    }
    if (
        routeNow() !== '/' ||
        document.hidden ||
        query.get('preview') === '0' ||
        matchMedia('(prefers-reduced-motion: reduce)').matches
    )
        return;
    const hero = document.getElementById('home-hero');
    if (!hero) return;
    const u = new URL(location.href);
    u.search = '?preview=1&clean=1';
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
    const blocked = p.run || changedElsewhere || entryPending;
    const { nextTier, completed } = getStageProgress(p);
    const title = {
        '/': 'SOULMORI',
        '/dungeons': '스테이지 선택',
        '/equipment': '장비',
        '/forge': '계승 강화',
        '/result': '전투 결과',
    }[path];
    shellHead.hidden = path === '/';
    document.getElementById('app-title').textContent = title;
    shellContent.className = 'app-content' + (path === '/' ? ' home' : '');
    if (path === '/') {
        shellContent.innerHTML = raidEntryHome({
            guest: escapeHTML(guestLabel()),
            version: VERSION,
            nextTier,
            completed,
            run: p.run,
            totalClears: p.clears.reduce((total, count) => total + count, 0),
            canForge: p.items.some((item) => !equipped(p, item.id)),
            blocked: changedElsewhere,
        });
        if (entryPending) setEntryFeedback(shellContent, true);
        syncInstallButton();
        syncDemo();
        return;
    }
    if (demoFrame) {
        demoFrame.remove();
        demoFrame = null;
    }
    const pending = p.run
        ? `<div class="panel"><b>진행 중인 던전 ${p.run.tier}단계</b><p class="helptext">${p.run.mode === 'online' ? '기존 온라인 채널에 다시 연결합니다.' : '이어 도전하면 같은 시도 번호로 전투 처음부터 시작합니다.'}</p><div class="detail-actions"><button data-resume class="primary">이어 도전</button><button data-abandon>도전 포기</button></div></div>`
        : '';
    if (path === '/dungeons') {
        const replayable = nextTier - 1;
        if (!replayable) {
            shellContent.innerHTML = `<div class="page">${pending}<section class="panel replay-empty" aria-labelledby="replay-title"><span aria-hidden="true">◇</span><h2 id="replay-title" tabindex="-1">아직 다시 도전할 보스가 없어요</h2><p>첫 번째 보스를 정복하면 여기서 다시 만날 수 있어요.</p><button type="button" class="primary" data-play data-entry-action data-idle-label="${p.run ? '이어 도전' : '게임 시작'}" ${changedElsewhere ? 'disabled' : ''}><span data-entry-label>${p.run ? '이어 도전' : '게임 시작'}</span></button><span class="entry-sr-only" data-entry-live role="status"></span></section></div>`;
            return;
        }
        const t = tierInfo(Math.min(menuState.tier ?? replayable, replayable));
        menuState.tier = t.tier;
        const options = p.clears
            .slice(0, replayable)
            .map((count, index) => {
                const stage = tierInfo(index + 1);
                return `<button type="button" class="tier ${t.tier === stage.tier ? 'selected' : ''}" data-tier="${stage.tier}" aria-pressed="${t.tier === stage.tier}"><b>${stage.tier}단계</b><strong>✓ 정복 ${count}회</strong></button>`;
            })
            .join('');
        shellContent.innerHTML = `<div class="page replay-page">${pending}<div class="page-title"><h2 id="replay-title" tabindex="-1">다시 도전할 보스</h2></div><p class="helptext">이전 스테이지에 도전해도 새 레이드의 진행은 그대로예요.</p><div class="dungeon-layout"><div class="panel"><div class="dungeon-grid" role="group" aria-label="정복한 스테이지">${options}</div></div><section class="panel replay-detail" aria-labelledby="replay-boss"><div class="boss-preview">${bossEmblem}<div><h3 id="replay-boss">천공의 석상 거수</h3><p>${t.tier}단계 · 정복 시 장비 ${LOOT.count}개</p></div></div><button type="button" class="primary wide" data-enter="${t.tier}" data-entry-action data-idle-label="${t.tier}단계 다시 도전" ${blocked ? 'disabled' : ''}><span data-entry-label>${t.tier}단계 다시 도전</span></button><span class="entry-sr-only" data-entry-live role="status"></span><details class="boss-facts"><summary>보스 상세</summary><div class="info-rows"><div class="info-row"><span>체력</span><b>${t.hp.toLocaleString('ko-KR')}</b></div><div class="info-row"><span>패턴 기본 피해</span><b>${t.damage}</b></div><div class="info-row"><span>방어력</span><b>${t.armor}</b></div><div class="info-row"><span>무기 공격력 드롭</span><b>${t.attackMin} ~ ${t.attackMax}</b></div></div></details></section></div></div>`;
    } else if (path === '/equipment') {
        const list = p.items
            .filter((i) => DEFINITIONS[i.defId].slot === menuState.slot)
            .sort(
                (a, b) =>
                    Number(equipped(p, b.id)) - Number(equipped(p, a.id)) ||
                    b.rarity - a.rarity ||
                    b.tier - a.tier ||
                    Number(b.id.slice(1)) - Number(a.id.slice(1)),
            );
        let i = itemOf(p, menuState.item);
        if (!i || DEFINITIONS[i.defId].slot !== menuState.slot) {
            menuState.item = p.equipped[menuState.slot];
            i = itemOf(p, menuState.item);
        }
        shellContent.innerHTML = `<div class="page">${pending}${statsStrip()}${slotStrip()}<div class="inventory-layout"><div class="panel"><div class="page-title" style="margin-bottom:8px"><b>${SLOT[menuState.slot]} 보관함</b><small>${list.length}개</small></div>${pageItems(list, menuState.page, 'item', i.id, true)}</div><div class="panel detail-panel">${itemDetail(i)}</div></div></div>`;
    } else if (path === '/forge') {
        let m = itemOf(p, menuState.main) || itemOf(p, p.equipped[menuState.slot]);
        menuState.main = m.id;
        menuState.slot = DEFINITIONS[m.defId].slot;
        const eligible = p.items.filter(
            (i) =>
                DEFINITIONS[i.defId].slot === menuState.slot && i.id !== m.id && !equipped(p, i.id),
        );
        let d = itemOf(p, menuState.donor);
        if (!d || !eligible.some((i) => i.id === d.id)) d = null;
        menuState.donor = d?.id || null;
        const rows = inheritance(m, d),
            possible = rows.some((r) => r.to > r.from);
        const def = DEFINITIONS[m.defId];
        shellContent.innerHTML = `<div class="page">${pending}<div class="page-title"><h2>장비 계승</h2><small>소비 장비 최초값 +20%</small></div>${slotStrip()}<div class="forge-head"><div><small>메인 장비 · 유지</small>${itemTile(m, `data-nav="/equipment"`)}</div><span style="text-align:center;color:#dac991;font-size:20px">+</span><div><small>소비 장비 · 소멸</small>${d ? itemTile(d, 'data-clear-donor') : '<div class="empty" style="border:1px dashed #829779;border-radius:8px;padding:12px">재료 선택</div>'}</div></div><div class="forge-layout"><div class="panel"><b>소비할 ${SLOT[menuState.slot]}</b><p class="helptext" style="margin:5px 0 8px">장착 중인 장비는 제외됩니다.</p>${pageItems(eligible, menuState.donorPage, 'donor', d?.id)}</div><div class="panel forge-panel"><b>강화 예상 범위</b>${rows.length ? `<table class="stat-table"><thead><tr><th>스탯</th><th>현재</th><th>소비</th><th>결과 범위</th></tr></thead><tbody>${rows.map((r) => `<tr><td>${STAT[r.id].name}</td><td>${statText(r.id, r.from, def)}</td><td>${r.donor === undefined ? '—' : statText(r.id, r.donor, def)}</td><td class="${r.to > r.from ? 'gain' : ''}">${r.to > r.from ? `${statText(r.id, r.from, def)} ~ ${statText(r.id, r.to, def)}` : '유지'}</td></tr>`).join('')}</tbody></table>` : '<p class="helptext">소비 장비를 선택하면 스탯별 결과 범위가 표시됩니다.</p>'}${d && !possible ? '<p class="helptext">개선 가능한 공통 수치가 없습니다. 소비되지 않습니다.</p>' : ''}<p class="helptext">메인의 옵션·고유 효과·희귀도는 유지됩니다. 선택한 재료만 소멸하며 수치는 감소하지 않습니다.</p>${menuState.forgeResult ? `<div class="forge-result"><b>계승 완료</b><br>${menuState.forgeResult.map((r) => `${STAT[r.id].name}: ${statText(r.id, r.from, def)} → ${statText(r.id, r.value, def)}`).join('<br>')}</div>` : ''}<button type="button" class="primary" data-confirm-forge ${!possible || blocked ? 'disabled' : ''}>계승 강화</button></div></div></div>`;
    } else {
        const r = p.lastResult;
        shellContent.innerHTML = `<div class="page"><div class="page-title"><h2>${r ? (r.status === 'cleared' ? '던전 정복!' : r.status === 'failed' ? '던전 실패' : '도전 종료') : '전투 기록 없음'}</h2><small>${r ? `${r.tier}단계` : ''}</small></div>${
            r
                ? `<div class="panel"><p class="helptext">보스 체력 감소 ${r.damage}% · 영혼 ${r.souls}마리</p><div class="result-items">${
                      r.items
                          .map((id) => itemOf(p, id))
                          .filter(Boolean)
                          .map(readonlyTile)
                          .join('') || '<div class="empty">획득 장비 없음</div>'
                  }</div></div>`
                : ''
        }<button type="button" class="primary" data-play ${changedElsewhere || entryPending ? 'disabled' : ''}>${p.run ? '이어서 도전' : '게임 시작'}</button><button type="button" data-nav="/equipment">장비 관리</button><button type="button" data-nav="/dungeons">스테이지 선택</button></div>`;
    }
}
async function checkRaidEntry() {
    return resolveRaidEntry({ healthUrl });
}
async function startAttempt(tier) {
    if (entryPending) return;
    entryPending = true;
    const from = routeNow();
    const usesInlineStatus = appMode === 'menu' && setEntryFeedback(shellContent, true);
    if (!usesInlineStatus) showStatus('레이드에 연결하는 중…', true);
    try {
        const entry = await checkRaidEntry();
        if (routeNow() !== from) return;
        const run = await mutate((p) => beginProgressionRun(p, tier, entry.mode));
        routeTo('/raid/' + run.id, appMode === 'raid');
    } finally {
        entryPending = false;
        if (!usesInlineStatus) shellStatus.hidden = true;
        if (appMode === 'menu' && routeNow() === from) setEntryFeedback(shellContent, false);
    }
}
async function abandonAttempt() {
    if (!current().run) return;
    if (!confirm('현재 도전을 포기할까요? 획득 장비는 지급되지 않습니다.')) return;
    await mutate((p) => settleRun(p, p.run.id, 'abandoned'));
    renderMenu();
}
function confirmForge() {
    const m = itemOf(current(), menuState.main),
        d = itemOf(current(), menuState.donor);
    if (!m || !d) return;
    const rows = inheritance(m, d);
    if (!rows.some((r) => r.to > r.from)) return;
    const dialog = document.getElementById('forge-confirm');
    dialog.querySelector('p').textContent =
        `${DEFINITIONS[d.defId].name} 1개가 소멸합니다. 결과는 표시 범위에서 무작위로 결정되며 현재값은 감소하지 않습니다.`;
    dialogReturnFocus = document.activeElement;
    dialog.showModal();
}
// Complete any isolation reload before the menu can start or resume a raid.
const reloadingForIsolation =
    pwa && appMode === 'menu' && save && !saveFailure && (await preparePwaIsolationReload())?.();
if (appMode === 'menu' && !reloadingForIsolation) {
    document.getElementById('app-home').onclick = () => routeTo('/');
    shellContent.addEventListener('click', async (ev) => {
        const b = ev.target.closest('button');
        if (!b || b.disabled || busy || entryPending) return;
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
                    menuState.page = 0;
                }
                routeTo(b.dataset.nav);
                return;
            }
            if (b.hasAttribute('data-play')) {
                const pendingRun = current().run;
                if (pendingRun) routeTo('/raid/' + pendingRun.id);
                else await startAttempt();
                return;
            }
            if (b.dataset.tier) {
                menuState.tier = Number(b.dataset.tier);
                renderMenu();
                shellContent.querySelector(`[data-tier="${menuState.tier}"]`)?.focus();
                return;
            }
            if (b.hasAttribute('data-resume')) {
                routeTo('/raid/' + current().run.id);
                return;
            }
            if (b.hasAttribute('data-abandon')) {
                await abandonAttempt();
                return;
            }
            if (b.dataset.enter) {
                await startAttempt(Number(b.dataset.enter));
                return;
            }
            if (b.dataset.slot) {
                menuState.slot = b.dataset.slot;
                menuState.page = menuState.donorPage = 0;
                menuState.item = menuState.main = current().equipped[b.dataset.slot];
                menuState.donor = null;
                menuState.forgeResult = null;
                renderMenu();
                return;
            }
            if (b.dataset.item) {
                menuState.item = b.dataset.item;
                renderMenu();
                return;
            }
            if (b.dataset.pageAction) {
                if (b.dataset.pageAction === 'item') menuState.page = Number(b.dataset.page);
                else menuState.donorPage = Number(b.dataset.page);
                renderMenu();
                return;
            }
            if (b.dataset.equip) {
                await mutate((p) => equipItem(p, b.dataset.equip));
                showStatus('장착 완료');
                renderMenu();
                return;
            }
            if (b.dataset.forgeMain) {
                menuState.main = b.dataset.forgeMain;
                menuState.donor = null;
                menuState.donorPage = 0;
                menuState.forgeResult = null;
                routeTo('/forge');
                return;
            }
            if (b.dataset.donor) {
                menuState.donor = b.dataset.donor;
                menuState.forgeResult = null;
                renderMenu();
                return;
            }
            if (b.hasAttribute('data-clear-donor')) {
                menuState.donor = null;
                renderMenu();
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
            const rows = await mutate((p) =>
                inheritItem(p, menuState.main, menuState.donor, new SeededPRNG(p.seed)),
            );
            dialog.close();
            menuState.forgeResult = rows;
            menuState.donor = null;
            menuState.donorPage = 0;
            renderMenu();
            showStatus('계승 완료 · 재료 1개 소비');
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
    document.addEventListener('visibilitychange', () => {
        if (routeNow() === '/') syncDemo();
    });
    renderMenu();
}
if (!laboratory && !reloadingForIsolation) {
    window.addEventListener('hashchange', () => {
        const dialog = document.getElementById('forge-confirm');
        if (dialog.open) dialog.close();
        const guestDialog = document.getElementById('guest-confirm');
        if (guestDialog.open) guestDialog.close();
        const match = raidRoute(routeNow());
        if (appMode === 'menu' && !match) {
            renderMenu();
            if (routeNow() === '/dungeons') document.getElementById('replay-title')?.focus();
            else if (routeNow() === '/') shellContent.querySelector('.main-play')?.focus();
        } else {
            location.reload();
        }
    });
}
async function completeProductRaid(status, details) {
    if (!activeRun) return null;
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
    return result;
}
function resultRaidAction(outcome) {
    const { nextTier } = getStageProgress(current());
    const tier = outcome === 'failed' ? Math.min(dungeonTier, nextTier) : nextTier;
    return { tier, label: tier === dungeonTier ? `${tier}단계 다시 도전` : `${tier}단계 도전` };
}
async function retryProductRaid(outcome) {
    await startAttempt(resultRaidAction(outcome).tier);
}

try {
    if (appMode !== 'menu') {
        if (activeRun?.mode === 'online' && !healthUrl)
            throw Error('온라인 서버 설정이 없습니다. 도전을 종료한 뒤 다시 입장해 주세요.');
        const { mountRaid } = await import('./raid/mount-raid.js');
        await mountRaid({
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
            retryProductRaid,
            resultRaidAction,
            showStatus,
            readonlyTile,
            getItem: (id) => itemOf(save.data, id),
            reloadAfterConflict: async () => {
                if (changedElsewhere) {
                    await save.load();
                    changedElsewhere = false;
                }
            },
        });
    }
} catch (error) {
    console.error(error);
    if (preview) {
        if (parent !== window) parent.postMessage({ type: 'soulmori-demo-failed' }, '*');
    } else {
        loadingEl.hidden = false;
        const onlineJoinFailed = error instanceof RaidJoinError && activeRun?.mode === 'online';
        const recovery = document.createElement('div');
        recovery.className = 'raid-load-recovery';
        const message = document.createElement('div');
        message.setAttribute('role', 'status');
        message.textContent = onlineJoinFailed
            ? '이전 레이드에 연결하지 못했어요. 다시 연결하거나 같은 보스로 새 도전을 시작할 수 있어요. 장비와 완료한 스테이지는 유지돼요.'
            : '게임 실행 오류: ' + error.message;
        recovery.append(message);
        loadingEl.replaceChildren(recovery);
        const controls = [];
        const addAction = (label, action) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'load-back';
            button.textContent = label;
            button.onclick = action;
            controls.push(button);
            recovery.append(button);
        };
        if (onlineJoinFailed) {
            addAction('다시 연결', () => location.reload());
            addAction('같은 보스로 새 도전', async () => {
                controls.forEach((button) => (button.disabled = true));
                message.textContent = '새 레이드 입장을 준비하는 중이에요…';
                try {
                    const entry = await checkRaidEntry();
                    const run = await mutate((p) => replaceOnlineRun(p, activeRun.id, entry.mode));
                    routeTo('/raid/' + run.id, true);
                } catch (retryError) {
                    message.textContent = retryError.message;
                    controls.forEach((button) => (button.disabled = false));
                }
            });
        }
        addAction('메인으로 돌아가기', () => routeTo('/'));
    }
}

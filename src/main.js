import { createMenuShowcase } from './ui/menu-showcase.js';
import { createRaidSessionActions } from './raid/session-actions.js';
import { mountMenuActions } from './ui/menu-actions.js';
import { showRewardComparison } from './ui/menu-reward-dialog.js';
import { escapeHTML } from './ui/html-text.js';
import { renderStageMenu, renderResultMenu } from './ui/menu-raid-pages.js';
import { renderEquipmentMenu, renderForgeMenu } from './ui/menu-equipment-pages.js';
import { rewardTileFor, hasFusionMaterials } from './ui/menu-gear-views.js';
import { preparePwaIsolationReload, registerPwa } from './vendor/gamekit/pwa.js';
import { createGuestProfile, formatGuestDisplayTag } from './vendor/gamekit/transport.js';
import { RaidJoinError, RaidSessionInvalidError } from './raid/entry.js';
import { showRaidRecovery } from './ui/online-raid-ui.js';
import { raidEntryHome, setEntryFeedback } from './ui/raid-entry-screen.js';
import { VERSION } from './version.js';
import { RAID_COMPATIBILITY } from './raid/network-settings.js';
import { renderCommunityPanel } from './community/panels.js';
import { openCommunitySession } from './community/session.js';
import { createProgressSave } from './progression/storage.js';
import {
    LOOT,
    defaultProfile,
    itemOf,
    getLoadout,
    getStageProgress,
    computeProfile,
} from './progression/model.js';

const query = new URLSearchParams(location.search);
const preview = query.get('preview') === '1';
const artLab = !preview && ['R1', 'R2', 'R3', 'R4'].includes(query.get('scene'));
const laboratory = preview || artLab;
const community = laboratory ? null : await openCommunitySession();
const panel = community?.surface === 'panel';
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
if (panel) {
    const path =
        community.action === 'equipment'
            ? routeNow() === '/forge'
                ? '/forge'
                : '/equipment'
            : '/';
    history.replaceState(null, '', '#' + path);
}
const raidRoute = (r) => /^\/raid\/([1-9]\d*)$/.exec(r);
const homeRoutes = new Set(['/', '/dungeons', '/equipment', '/forge', '/result']);
const seedNow = () => crypto.getRandomValues(new Uint32Array(1))[0];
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
        if (community) window.addEventListener('pagehide', () => save.dispose(), { once: true });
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
    if (
        match &&
        save.data.run &&
        String(save.data.run.id) === match[1] &&
        (!community?.mode || (save.data.run.mode ?? 'local') === community.mode)
    ) {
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
const directEntry = Boolean(community?.mode && routeNow() === '/');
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
let closingPanel = false;
let busy = false,
    pendingEntry = null,
    statusTimer = 0,
    dialogReturnFocus = null;
if (panel)
    community.onClose(() => {
        if (busy) closingPanel = true;
        else community.requestReturn();
    });
function showStatus(text, persistent = false) {
    shellStatus.textContent = text;
    shellStatus.hidden = false;
    clearTimeout(statusTimer);
    if (!persistent) statusTimer = setTimeout(() => (shellStatus.hidden = true), 3000);
}
function routeTo(path, replace = false, state = null) {
    if (path === '/' && (panel || community?.mode)) return community.requestReturn();
    if (panel && !['/equipment', '/forge'].includes(path)) return;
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
        if (closingPanel) community.requestReturn();
        return result;
    } finally {
        busy = false;
        closingPanel = false;
    }
}
function setMenuVisible() {
    document.body.classList.add('menu-mode');
    shell.hidden = false;
    loadingEl.hidden = true;
}
function rewardTile(item) {
    return rewardTileFor(current(), item);
}
const menuShowcase = createMenuShowcase({
    routeNow,
    hasPendingEntry: () => pendingEntry !== null,
    isDisabled: () => query.get('preview') === '0',
});
const syncDemo = menuShowcase.sync;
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
    if (panel && renderCommunityPanel({ community, shellContent, menuShowcase, profile: p, path }))
        return;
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
    menuShowcase.clear();
    const returnActions =
        path === '/equipment' || path === '/forge' ? gearReturnActions(blocked) : '';
    switch (path) {
        case '/dungeons':
            renderStageMenu(shellContent, p, menuState, nextTier, changedElsewhere, blocked);
            break;
        case '/equipment':
            renderEquipmentMenu(
                shellContent,
                p,
                menuState,
                gearOrigin(),
                guestLabel(),
                returnActions,
                blocked,
            );
            break;
        case '/forge':
            renderForgeMenu(shellContent, p, menuState, returnActions, blocked);
            break;
        default:
            renderResultMenu(shellContent, p, blocked, resultRaidAction, rewardTile);
    }
}
const {
    startAttempt,
    replaceActiveOnlineRun,
    abandonDisconnectedRaid,
    saveFieldLoot,
    completeProductRaid,
} = createRaidSessionActions({
    healthUrl,
    entryMode: community?.mode,
    routeNow,
    routeTo,
    loadingEl,
    shellContent,
    shellStatus,
    showStatus,
    syncDemo,
    mutate,
    current,
    get appMode() {
        return appMode;
    },
    get activeRun() {
        return activeRun;
    },
    get hasDemo() {
        return menuShowcase.hasFrame;
    },
    get pendingEntry() {
        return pendingEntry;
    },
    set pendingEntry(value) {
        pendingEntry = value;
    },
    get changedElsewhere() {
        return changedElsewhere;
    },
    updateSave: (change) => save.update(change),
    noteConflict() {
        changedElsewhere = true;
    },
});

const gearDialog = document.getElementById('gear-details');
const menuActions = {
    shellContent,
    gearDialog,
    guestProfile,
    guestLabel,
    pwa,
    appleMobile,
    syncInstallButton,
    routeNow,
    current,
    routeTo,
    mutate,
    renderMenu,
    showStatus,
    rewardTile,
    menuState,
    gearOrigin,
    startAttempt,
    get busy() {
        return busy;
    },
    get pendingEntry() {
        return pendingEntry;
    },
    get changedElsewhere() {
        return changedElsewhere;
    },
    get dialogReturnFocus() {
        return dialogReturnFocus;
    },
    setDialogFocus(control) {
        dialogReturnFocus = control;
    },
    noteConflict() {
        changedElsewhere = true;
    },
};

// Complete any isolation reload before the menu can start or resume a raid.
const reloadingForIsolation =
    pwa && appMode === 'menu' && save && !saveFailure && (await preparePwaIsolationReload())?.();
if (appMode === 'menu' && !reloadingForIsolation && !directEntry) {
    document.getElementById('app-home').onclick = () =>
        routeTo(panel && routeNow() === '/forge' ? '/equipment' : '/');
    mountMenuActions(menuActions);
    menuShowcase.bind();
    renderMenu();
    if (routeNow() === '/' && matchMedia('(pointer: fine)').matches) focusMenuHeading('/');
}
if (!laboratory && !reloadingForIsolation) {
    gearDialog.addEventListener('close', () => dialogReturnFocus?.focus({ preventScroll: true }));
    const rewardRoot =
        appMode === 'raid' ? document.getElementById('raid-reward-items') : shellContent;
    rewardRoot.addEventListener('click', (event) => {
        const tile = event.target.closest('[data-reward]');
        if (tile && !busy && !pendingEntry) showRewardComparison(tile, menuActions);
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
            if (community?.mode) throw new RaidJoinError('진행 중인 도전의 버전이 다릅니다.');
            await replaceActiveOnlineRun();
            return;
        }
        if (!healthUrl) throw new RaidJoinError('온라인 서버 설정을 확인하지 못했어요.');
    }
    try {
        const { mountRaid } = await import('./raid/mount-raid.js');
        const openBrowserRaidSocket =
            activeRun?.mode === 'online' &&
            query.get('browserStar') !== 'wss' &&
            typeof globalThis.RTCPeerConnection === 'function'
                ? (await import('./raid/relay/browser-star-preview.js')).openPreferredRaidSocket
                : undefined;
        await mountRaid({
            firstRaid: Boolean(activeRun && !save.data.clears.some(Boolean)),
            rehearsal,
            launchSeed,
            launchProfile,
            dungeonTier,
            activeRun,
            onlineConfig:
                activeRun?.mode === 'online'
                    ? { healthUrl, guest: guestProfile.get(), openBrowserRaidSocket }
                    : null,
            preview,
            appMode,
            routeTo,
            returnToCommunity: community?.requestReturn,
            completeProductRaid,
            abandonDisconnectedRaid,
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
        if (community?.mode || !(error instanceof RaidSessionInvalidError)) throw error;
        await replaceActiveOnlineRun(error.channel);
    }
}

community?.ready();
try {
    if (directEntry) {
        if (!save || saveFailure)
            throw new RaidJoinError('저장 데이터를 열 수 없습니다. 기존 기록은 유지됩니다.');
        loadingEl.textContent = '레이드에 연결하는 중…';
        await startAttempt();
    } else if (appMode !== 'menu') await launchRaid();
} catch (error) {
    if (!(error instanceof RaidJoinError)) console.error(error);
    if (preview) {
        if (parent !== window) parent.postMessage({ type: 'soulmori-demo-failed' }, '*');
    } else {
        loadingEl.hidden = false;
        showRaidRecovery(
            loadingEl,
            error instanceof RaidJoinError ? error.message : '게임 실행 오류: ' + error.message,
            true,
            community?.requestReturn ?? (() => routeTo('/')),
            activeRun?.mode === 'online' && error instanceof RaidJoinError
                ? abandonDisconnectedRaid
                : undefined,
        );
        if (community)
            loadingEl.querySelector('[data-recovery-back]').textContent = '마을로 돌아가기';
    }
}

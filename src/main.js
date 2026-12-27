import { GearMenuSelection } from './ui/gear-menu-selection.js';
import { importCommunityGame } from './vendor/community/bridge.js';
import { createNavigation, routeNow, raidRoute } from './ui/navigation.js';
import { createMenuShowcase } from './ui/menu-showcase.js';
import { createRaidSessionActions } from './raid/session-actions.js';
import { mountMenuActions } from './ui/menu-actions.js';
import { showRewardComparison } from './ui/menu-reward-dialog.js';
import { escapeHTML } from './ui/html-text.js';
import { renderStageMenu, renderResultMenu } from './ui/menu-raid-pages.js';
import { renderEquipmentMenu, renderForgeMenu } from './ui/menu-equipment-pages.js';
import { GearForgeAvailability, GearMenuView } from './ui/menu-gear-views.js';
import { preparePwaIsolationReload, registerPwa } from './vendor/gamekit/pwa.js';
import { createGuestProfile, formatGuestDisplayTag } from './vendor/gamekit/transport.js';
import { RaidJoinError, RaidSessionInvalidError } from './raid/entry.js';
import { RaidRecoveryCard } from './ui/online-raid-ui.js';
import { raidEntryHome, setEntryFeedback } from './ui/raid-entry-screen.js';
import { VERSION } from './version.js';
import { RAID_COMPATIBILITY } from './raid/network-settings.js';
import { PartyRun } from './community/party-run.js';
import { openPanel } from './community/panel-session.js';
import { openCommunitySession } from './community/session.js';
import { ProductSaveSession, ProductRaidSession, MenuInteraction } from './ui/product-session.js';
import { LOOT, ProgressionProfile, RaidLoadout } from './progression/model.js';

const query = new URLSearchParams(location.search);
const preview = query.get('preview') === '1';
const guidedPreview = preview && parent !== window && query.get('guide') === '1';
const artLab = !preview && ['R1', 'R2', 'R3', 'R4'].includes(query.get('scene'));
const laboratory = preview || artLab;
const community = laboratory ? null : await openCommunitySession(openPanel);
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
const account = new ProductSaveSession();
const product = new ProductRaidSession();
const interaction = new MenuInteraction(shellStatus);
const current = () => account.data;
const mutate = account.mutate.bind(account);
const showStatus = interaction.showStatus.bind(interaction);
if (!laboratory)
    await account.load(seedNow, community, () => {
        if (product.mode === 'menu') {
            showStatus('다른 탭에서 저장이 변경됐어요. 새로고침 후 계속해 주세요.', true);
            if (!shell.hidden) renderMenu();
        }
    });
if (laboratory) {
    product.inspectLab();
    if (preview) {
        document.body.classList.add('preview-mode');
        if (parent !== window) parent.postMessage({ type: 'soulmori-demo-loading' }, '*');
    }
} else if (account.available) {
    const match = raidRoute(routeNow());
    if (
        match &&
        account.data.run &&
        String(account.data.run.id) === match[1] &&
        (!community?.mode || (account.data.run.mode ?? 'local') === community.mode)
    ) {
        product.resume(account.data.run);
        document.body.classList.add('product-raid');
    } else if (match) {
        history.replaceState(
            null,
            '',
            account.data.lastResult?.id === Number(match[1]) ? '#/result' : '#/',
        );
    }
}
const directEntry = Boolean(community?.mode && routeNow() === '/');
// Only isolated demos and R4 rehearsals accept a URL tier. Product raids use their ticket.
const requestedTier = query.get('tier');
const validTier = /^[1-9]\d*$/.test(requestedTier) && Number(requestedTier) <= LOOT.tiers;
const rehearsal = artLab && query.get('scene') === 'R4' && validTier;
product.configureTier((preview || rehearsal) && validTier ? Number(requestedTier) : 1);

const menuState = new GearMenuSelection();
const { routeTo, focusMenuHeading } = createNavigation({
    community,
    laboratory,
    appMode: directEntry ? 'raid' : product.mode,
    renderMenu,
    shellContent,
});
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
function setMenuVisible() {
    document.body.classList.add('menu-mode');
    shell.hidden = false;
    loadingEl.hidden = true;
}
function rewardTile(item) {
    return GearMenuView.rewardTileFor(current(), item);
}
const menuShowcase = createMenuShowcase({
    routeNow,
    hasPendingEntry: () => interaction.pending !== null,
    isDisabled: () => query.get('preview') === '0',
});
const syncDemo = menuShowcase.sync;
function renderMenu() {
    if (product.mode !== 'menu') return;
    setMenuVisible();
    let path = routeNow();
    if (!homeRoutes.has(path)) {
        path = '/';
        history.replaceState(null, '', '#/');
    }
    if (!account.available) {
        shellHead.hidden = false;
        shellContent.className = 'app-content';
        shellContent.innerHTML = `<div class="page"><div class="error-box">저장 데이터를 열 수 없습니다. 기존 기록은 덮어쓰지 않았습니다.<br>${escapeHTML(account.error?.message || '저장소 초기화 실패')}</div><button type="button" data-reload>다시 불러오기</button></div>`;
        return;
    }
    const p = current();
    const blocked = account.conflicted || interaction.pending !== null;
    const { nextTier, completed } = ProgressionProfile.getStageProgress(p);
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
            canForge: GearForgeAvailability.hasFusionMaterials(p),
            blocked: account.conflicted,
        });
        if (interaction.pending) setEntryFeedback(shellContent, true);
        syncInstallButton();
        syncDemo();
        return;
    }
    menuShowcase.clear();
    const returnActions =
        path === '/equipment' || path === '/forge' ? gearReturnActions(blocked) : '';
    switch (path) {
        case '/dungeons':
            renderStageMenu(shellContent, p, menuState, nextTier, account.conflicted, blocked);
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
        return product.mode;
    },
    get activeRun() {
        return product.run;
    },
    get hasDemo() {
        return menuShowcase.hasFrame;
    },
    get pendingEntry() {
        return interaction.pending;
    },
    set pendingEntry(value) {
        interaction.waitFor(value);
    },
    get changedElsewhere() {
        return account.conflicted;
    },
    updateSave: (change) => account.update(change),
    noteConflict() {
        account.noteConflict();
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
        return account.busy;
    },
    get pendingEntry() {
        return interaction.pending;
    },
    get changedElsewhere() {
        return account.conflicted;
    },
    get dialogReturnFocus() {
        return interaction.focus;
    },
    setDialogFocus(control) {
        interaction.returnFocusTo(control);
    },
    noteConflict() {
        account.noteConflict();
    },
};

// Complete any isolation reload before the menu can start or resume a raid.
const reloadingForIsolation =
    pwa && product.mode === 'menu' && account.available && (await preparePwaIsolationReload())?.();
if (product.mode === 'menu' && !reloadingForIsolation && !directEntry) {
    document.getElementById('app-home').onclick = () => routeTo('/');
    mountMenuActions(menuActions);
    menuShowcase.bind();
    renderMenu();
    if (routeNow() === '/' && matchMedia('(pointer: fine)').matches) focusMenuHeading('/');
}
if (!laboratory && !reloadingForIsolation) {
    gearDialog.addEventListener('close', () => interaction.focus?.focus({ preventScroll: true }));
    const rewardRoot =
        product.mode === 'raid' || directEntry
            ? document.getElementById('raid-reward-items')
            : shellContent;
    rewardRoot.addEventListener('click', (event) => {
        const tile = event.target.closest('[data-reward]');
        if (tile && !account.busy && !interaction.pending) showRewardComparison(tile, menuActions);
    });
    window.addEventListener('hashchange', () => {
        const dialog = document.getElementById('forge-confirm');
        if (dialog.open) dialog.close();
        if (gearDialog.open) gearDialog.close();
        const guestDialog = document.getElementById('guest-confirm');
        if (guestDialog.open) guestDialog.close();
        const match = raidRoute(routeNow());
        if (product.mode === 'menu' && !match) {
            // A late probe must not launch a raid or clear the new screen's own pending state.
            interaction.cancelEntry();
            renderMenu();
            focusMenuHeading(routeNow());
        } else {
            location.reload();
        }
    });
}
function resultRaidAction(outcome, playedTier = product.tier) {
    const { nextTier } = ProgressionProfile.getStageProgress(current());
    const tier = outcome === 'failed' ? Math.min(playedTier, nextTier) : nextTier;
    const label = tier === playedTier ? `${tier}단계 다시 도전` : `다음 도전 · ${tier}단계`;
    return { tier, label };
}
async function retryProductRaid(outcome) {
    await startAttempt(resultRaidAction(outcome).tier);
}

async function onlineSocket() {
    return product.run?.mode === 'online' &&
        query.get('browserStar') !== 'wss' &&
        typeof globalThis.RTCPeerConnection === 'function'
        ? (await import('./raid/relay/browser-star-preview.js')).openPreferredRaidSocket
        : undefined;
}

async function launchRaid(partyRun) {
    const locked = community?.mode || product.run?.privateChannel;
    if (product.run?.mode === 'online') {
        if (product.run.version !== RAID_COMPATIBILITY.version) {
            if (locked) throw new RaidJoinError('진행 중인 도전의 버전이 다릅니다.');
            return replaceActiveOnlineRun();
        }
        if (!healthUrl) throw new RaidJoinError('온라인 서버 설정을 확인하지 못했어요.');
    }
    try {
        const { mountRaid } = await importCommunityGame();
        const openBrowserRaidSocket = await onlineSocket();
        await mountRaid({
            firstRaid: Boolean(product.run && !account.data.clears.some(Boolean)),
            rehearsal,
            launchSeed: product.run?.seed ?? 1209,
            launchProfile: RaidLoadout.computeProfile(
                product.run?.loadout ??
                    ProgressionProfile.getLoadout(ProgressionProfile.defaultProfile(1)),
                laboratory ? query.get('look') : product.run?.look,
            ),
            dungeonTier: product.tier,
            activeRun: product.run,
            onlineConfig:
                product.run?.mode === 'online'
                    ? { healthUrl, guest: guestProfile.get(), openBrowserRaidSocket, partyRun }
                    : null,
            preview,
            guidedPreview,
            appMode: product.mode,
            routeTo,
            returnToCommunity: community?.requestReturn,
            completeProductRaid,
            abandonDisconnectedRaid,
            saveFieldLoot,
            retryProductRaid,
            resultRaidAction,
            showStatus,
            readonlyTile: rewardTile,
            getItem: (id) => ProgressionProfile.itemOf(account.data, id),
            reloadAfterConflict: async () => {
                await account.reloadAfterConflict();
            },
        });
    } catch (error) {
        if (locked || !(error instanceof RaidSessionInvalidError)) throw error;
        await replaceActiveOnlineRun(error.channel);
    }
}

let partyRun;
try {
    if (directEntry) {
        if (!account.available)
            throw new RaidJoinError('저장 데이터를 열 수 없습니다. 기존 기록은 유지됩니다.');
        loadingEl.hidden = false;
        loadingEl.textContent = '레이드에 연결하는 중…';
        if (community.party)
            partyRun = await PartyRun.prepare({ community, healthUrl, profile: current(), mutate });
        const ticket = partyRun ? partyRun.run : await startAttempt();
        if (!ticket || community.signal.aborted)
            throw new RaidJoinError('레이드 입장이 취소되었어요.');
        product.enter(ticket, Boolean(partyRun));
        history.replaceState(null, '', '#/raid/' + product.run.id);
        document.body.classList.add('product-raid');
    }
    if (product.mode !== 'menu') await launchRaid(partyRun);
    community?.ready();
} catch (error) {
    if (!(error instanceof RaidJoinError)) console.error(error);
    if (community?.party) {
        partyRun?.close();
        await community.requestReturn();
    } else if (preview) {
        if (parent !== window) parent.postMessage({ type: 'soulmori-demo-failed' }, '*');
    } else {
        loadingEl.hidden = false;
        new RaidRecoveryCard(
            loadingEl,
            error instanceof RaidJoinError ? error.message : '게임 실행 오류: ' + error.message,
            true,
            community?.requestReturn ?? (() => routeTo('/')),
            product.run?.mode === 'online' && error instanceof RaidJoinError
                ? abandonDisconnectedRaid
                : undefined,
        ).showRaidRecovery();
        if (community) {
            loadingEl.querySelector('[data-recovery-back]').textContent = '마을로 돌아가기';
            community.ready();
        }
    }
}

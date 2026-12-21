import { createGuestProfile, formatGuestDisplayTag } from '../vendor/gamekit/transport.js';
import { createProgressSave } from '../progression/storage.js';
import { renderEquipmentMenu, renderForgeMenu } from '../ui/menu-equipment-pages.js';
import { createMenuShowcase } from '../ui/menu-showcase.js';
import { mountMenuActions } from '../ui/menu-actions.js';
import { routeNow, openPanelRoute } from '../ui/navigation.js';
import { renderCommunityPanel } from './panels.js';

function equipmentController(community, save, content, showStatus) {
    const { signal } = community;
    const guest = createGuestProfile({ gameCode: 'soulmori', locale: 'ko' }).get();
    const nickname = guest.nickname + (formatGuestDisplayTag(guest.displayId) ?? '');
    const state = { slot: 'weapon', donorPage: 0 };
    const home = document.getElementById('app-home');
    const gearDialog = document.getElementById('gear-details');
    let focus,
        write,
        changed = false;
    function renderMenu() {
        if (signal.aborted) return;
        const path = routeNow();
        const forge = path === '/forge';
        document.getElementById('app-title').textContent = forge ? '장비 합성' : '장비';
        content.className = 'app-content gear-route';
        renderCommunityPanel({ community, shellContent: content, path });
        if (forge) renderForgeMenu(content, save.data, state, '', changed);
        else renderEquipmentMenu(content, save.data, state, null, nickname, '', changed);
    }
    function routeTo(path) {
        if (!['/equipment', '/forge'].includes(path)) return;
        history.replaceState(null, '', '#' + path);
        renderMenu();
        document.getElementById('app-title').focus();
    }
    async function mutate(fn) {
        if (write || changed || signal.aborted) throw Error('저장 상태를 확인해 주세요.');
        let result;
        try {
            write = save.update((p) => {
                result = fn(p);
            });
            await write;
            return result;
        } finally {
            write = null;
        }
    }
    community.onClose(async () => {
        if (write) await write;
        await community.requestReturn();
    });
    save.onExternalChange(() => {
        if (signal.aborted) return;
        changed = true;
        renderMenu();
        showStatus('다른 탭에서 저장이 변경됐어요. 장비 관리를 다시 열어 주세요.', true);
    });
    gearDialog.addEventListener('close', () => focus?.focus({ preventScroll: true }), { signal });
    home.addEventListener('click', () => routeTo('/equipment'), { signal });
    mountMenuActions({
        signal,
        shellContent: content,
        gearDialog,
        showStatus,
        renderMenu,
        routeNow,
        routeTo,
        current: () => save.data,
        menuState: state,
        mutate,
        gearOrigin: () => null,
        setDialogFocus(el) {
            focus = el;
        },
        get dialogReturnFocus() {
            return focus;
        },
        get busy() {
            return Boolean(write);
        },
    });
    renderMenu();
}

export async function openPanel(community) {
    const { signal } = community;
    const save = createProgressSave(() => crypto.getRandomValues(new Uint32Array(1))[0]);
    const shell = document.getElementById('app-shell');
    const content = document.getElementById('app-content');
    const status = document.getElementById('app-status');
    const demo = createMenuShowcase({
        routeNow,
        hasPendingEntry: () => false,
        isDisabled: () => false,
    });
    let timer;
    function showStatus(text, persistent = false) {
        if (signal.aborted) return;
        clearTimeout(timer);
        status.textContent = text;
        status.hidden = false;
        if (!persistent) timer = setTimeout(() => (status.hidden = true), 3000);
    }
    community.onDeactivate(() => {
        clearTimeout(timer);
        demo.clear();
        for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
        document.activeElement?.blur();
        content.replaceChildren();
        content.scrollTop = 0;
        delete content.dataset.gearPage;
        shell.hidden = status.hidden = true;
        document.body.classList.remove('shrine-panel', 'menu-mode');
        history.replaceState(null, '', location.pathname + location.search);
        save.dispose();
    });
    await save.load();
    if (signal.aborted) return;
    openPanelRoute(community.action);
    document.body.classList.add('menu-mode');
    shell.hidden = false;
    document.getElementById('loading').hidden = true;
    if (community.action === 'equipment') equipmentController(community, save, content, showStatus);
    else {
        community.onClose(community.requestReturn);
        demo.bind(signal);
        renderCommunityPanel({
            community,
            shellContent: content,
            menuShowcase: demo,
            profile: save.data,
            path: routeNow(),
        });
    }
    community.ready();
}

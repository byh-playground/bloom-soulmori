import { createGuestProfile, formatGuestDisplayTag } from '../vendor/gamekit/transport.js';
import { createProgressSave } from '../progression/storage.js';
import { EquipmentMenuPages } from '../ui/menu-equipment-pages.js';
import { MenuActions } from '../ui/menu-actions.js';
import { Navigation } from '../ui/navigation.js';
import { CommunityPanelView } from './panels.js';
import { GearMenuSelection } from '../ui/gear-menu-selection.js';

export class CommunityEquipmentController {
    #ports;
    #state = new GearMenuSelection();
    #page;
    #view;
    #focus;
    #write;
    #changed = false;
    constructor(community, save, content, showStatus) {
        const { signal } = community;
        const guest = createGuestProfile({ gameCode: 'soulmori', locale: 'ko' }).get();
        const nickname = guest.nickname + (formatGuestDisplayTag(guest.displayId) ?? '');
        const home = document.getElementById('app-home');
        const gearDialog = document.getElementById('gear-details');
        this.#ports = { community, save, content, showStatus, signal, nickname };
        this.#page = new EquipmentMenuPages(content, this.#state);
        this.#view = new CommunityPanelView(content);
        community.onClose(async () => {
            if (this.#write) await this.#write;
            await community.requestReturn();
        });
        save.onExternalChange(() => {
            if (signal.aborted) return;
            this.#changed = true;
            this.renderMenu();
            showStatus('다른 탭에서 저장이 변경됐어요. 장비 관리를 다시 열어 주세요.', true);
        });
        gearDialog.addEventListener('close', () => this.#focus?.focus({ preventScroll: true }), {
            signal,
        });
        home.addEventListener('click', () => this.routeTo('/equipment'), { signal });
        const owner = this;
        new MenuActions({
            signal,
            shellContent: content,
            gearDialog,
            showStatus,
            renderMenu: this.renderMenu.bind(this),
            routeNow: Navigation.routeNow,
            routeTo: this.routeTo.bind(this),
            current: () => save.data,
            menuState: this.#state,
            mutate: this.mutate.bind(this),
            gearOrigin: () => null,
            setDialogFocus(el) {
                owner.#focus = el;
            },
            get dialogReturnFocus() {
                return owner.#focus;
            },
            get busy() {
                return Boolean(owner.#write);
            },
        });
        this.renderMenu();
    }

    renderMenu() {
        const { signal, content, save, nickname } = this.#ports;
        if (signal.aborted) return;
        const path = Navigation.routeNow();
        const forge = path === '/forge';
        document.getElementById('app-title').textContent = forge ? '장비 합성' : '장비';
        content.className = 'app-content gear-route';
        this.#view.render(path);
        if (forge) this.#page.renderForgeMenu(save.data, '', this.#changed);
        else this.#page.renderEquipmentMenu(save.data, null, nickname, '', this.#changed);
    }
    routeTo(path) {
        if (!['/equipment', '/forge'].includes(path)) return;
        history.replaceState(null, '', '#' + path);
        this.renderMenu();
        document.getElementById('app-title').focus();
    }
    async mutate(fn) {
        const { save, signal } = this.#ports;
        if (this.#write || this.#changed || signal.aborted)
            throw Error('저장 상태를 확인해 주세요.');
        let result;
        try {
            this.#write = save.update((p) => {
                result = fn(p);
            });
            await this.#write;
            return result;
        } finally {
            this.#write = null;
        }
    }
}
export class CommunityPanelSession {
    #ports;
    #timer;
    #controller;
    constructor(community, { createStore = createProgressSave } = {}) {
        this.#community = community;
        this.#createStore = createStore;
    }
    #community;
    #createStore;
    async openPanel() {
        const community = this.#community;
        const { signal } = community;
        const save = this.#createStore(() => crypto.getRandomValues(new Uint32Array(1))[0]);
        const shell = document.getElementById('app-shell');
        const content = document.getElementById('app-content');
        const status = document.getElementById('app-status');
        this.#ports = { signal, save, shell, content, status };
        community.onDeactivate(() => {
            clearTimeout(this.#timer);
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
        Navigation.openPanelRoute(community.action);
        document.body.classList.add('menu-mode');
        shell.hidden = false;
        document.getElementById('loading').hidden = true;
        // Equipment is the only panel action activated in this document; the
        // showcase action is handled inside the SDK and never reaches here.
        this.#controller = new CommunityEquipmentController(
            community,
            save,
            content,
            this.showStatus.bind(this),
        );
        community.ready();
    }
    showStatus(text, persistent = false) {
        const { signal, status } = this.#ports;
        if (signal.aborted) return;
        clearTimeout(this.#timer);
        status.textContent = text;
        status.hidden = false;
        if (!persistent) this.#timer = setTimeout(() => (status.hidden = true), 3000);
    }
}
export async function openPanel(community) {
    return new CommunityPanelSession(community).openPanel();
}

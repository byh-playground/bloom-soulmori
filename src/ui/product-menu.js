import { HtmlText } from './html-text.js';
import { RaidEntryScreen } from './raid-entry-screen.js';
import { GearForgeAvailability } from './menu-gear-views.js';
import { ProgressionProfile } from '../progression/model.js';
import { VERSION } from '../version.js';
export class ProductMenu {
    #ports;
    constructor(ports) {
        this.#ports = ports;
    }
    #gearReturnActions(blocked) {
        if (!this.#ports.gearOrigin()) return '';
        const r = this.#ports.current().lastResult;
        const action = this.#ports.resultRaidAction(r.status, r.tier);
        return `<footer class="gear-return" aria-label="다음 도전"><button type="button" data-nav="/result">전투 결과</button><button type="button" class="primary" data-enter="${action.tier}" data-entry-action ${blocked ? 'disabled' : ''}><span data-entry-label>${action.label}</span></button><span class="entry-sr-only" data-entry-live role="status"></span></footer>`;
    }
    #setMenuVisible() {
        document.body.classList.add('menu-mode');
        this.#ports.shell.hidden = false;
        this.#ports.loadingEl.hidden = true;
    }
    renderMenu() {
        if (this.#ports.product.mode !== 'menu') return;
        this.#setMenuVisible();
        let path = this.#ports.routeNow();
        if (!this.#ports.homeRoutes.has(path)) {
            path = '/';
            history.replaceState(null, '', '#/');
        }
        if (!this.#ports.account.available) {
            this.#ports.shellHead.hidden = false;
            this.#ports.shellContent.className = 'app-content';
            this.#ports.shellContent.innerHTML = `<div class="page"><div class="error-box">저장 데이터를 열 수 없습니다. 기존 기록은 덮어쓰지 않았습니다.<br>${HtmlText.escapeHTML(this.#ports.account.error?.message || '저장소 초기화 실패')}</div><button type="button" data-reload>다시 불러오기</button></div>`;
            return;
        }
        const p = this.#ports.current();
        const blocked = this.#ports.account.conflicted || this.#ports.interaction.pending !== null;
        const { nextTier, completed } = ProgressionProfile.getStageProgress(p);
        const title = {
            '/': 'SOULMORI',
            '/dungeons': '스테이지 선택',
            '/equipment': '장비',
            '/forge': '장비 합성',
            '/result': '전투 결과',
        }[path];
        this.#ports.shellHead.hidden = path === '/';
        document.getElementById('app-title').textContent = title;
        this.#ports.shellContent.className =
            'app-content' +
            (path === '/' ? ' home' : ['/equipment', '/forge'].includes(path) ? ' gear-route' : '');
        if (path === '/') {
            this.#ports.shellContent.innerHTML = RaidEntryScreen.raidEntryHome({
                look: p.look,
                guest: HtmlText.escapeHTML(this.#ports.guestLabel()),
                version: VERSION,
                nextTier,
                completed,
                totalClears: p.clears.reduce((total, count) => total + count, 0),
                canForge: GearForgeAvailability.hasFusionMaterials(p),
                blocked: this.#ports.account.conflicted,
            });
            if (this.#ports.interaction.pending) this.#ports.entryFeedback.setEntryFeedback(true);
            this.#ports.syncInstallButton();
            this.#ports.syncDemo();
            return;
        }
        this.#ports.menuShowcase.clear();
        const returnActions =
            path === '/equipment' || path === '/forge' ? this.#gearReturnActions(blocked) : '';
        switch (path) {
            case '/dungeons':
                this.#ports.raidPages.renderStageMenu(
                    p,
                    this.#ports.menuState,
                    nextTier,
                    this.#ports.account.conflicted,
                    blocked,
                );
                break;
            case '/equipment':
                this.#ports.gearPages.renderEquipmentMenu(
                    p,
                    this.#ports.gearOrigin(),
                    this.#ports.guestLabel(),
                    returnActions,
                    blocked,
                );
                break;
            case '/forge':
                this.#ports.gearPages.renderForgeMenu(p, returnActions, blocked);
                break;
            default:
                this.#ports.raidPages.renderResultMenu(
                    p,
                    blocked,
                    this.#ports.resultRaidAction,
                    this.#ports.rewardTile,
                );
        }
    }
}

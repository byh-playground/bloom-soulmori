import { ArcherPicker } from './archer-picker.js';
import { DEFINITIONS, ProgressionProfile, EquipmentFusion } from '../progression/model.js';
import { GearMenuView } from './menu-gear-views.js';

export class MenuActions {
    #ctx;
    #guestNodes;
    #forgeDialog;
    constructor(ctx) {
        this.#ctx = ctx;
        const { shellContent } = ctx;
        shellContent.addEventListener('click', this.#click.bind(this), { signal: ctx.signal });
        if (ctx.guestProfile) this.#bindGuestDialog();
        this.#bindForgeDialog();
    }
    async #click(event) {
        const ctx = this.#ctx,
            { showStatus } = ctx;
        const button = event.target.closest('button');
        if (!button || button.disabled || ctx.busy || ctx.pendingEntry) return;
        try {
            await (this.#handleUtilities(button) ||
                this.#handleRaidNavigation(button) ||
                this.#handleEquipment(button) ||
                this.#handleForge(button));
        } catch (error) {
            showStatus(error.message, true);
        }
    }
    async #installAppButton(button, pwa, appleMobile, syncInstallButton) {
        if (pwa?.installable) {
            button.disabled = true;
            try {
                await pwa.install();
            } finally {
                button.disabled = false;
                syncInstallButton();
            }
        } else if (appleMobile) {
            document.getElementById('install-help').showModal();
        }
    }

    async #commitGearSelection(id) {
        const { mutate, showStatus, renderMenu } = this.#ctx;
        await mutate((p) => new ProgressionProfile(p).equipItem(id));
        showStatus('장착 완료');
        renderMenu();
        document.getElementById('gear-compare-title')?.focus({ preventScroll: true });
    }
    #handleUtilities(b) {
        const ctx = this.#ctx;
        const {
            pwa,
            appleMobile,
            syncInstallButton,
            current,
            routeNow,
            mutate,
            renderMenu,
            showStatus,
            guestProfile,
        } = ctx;
        if (b.hasAttribute('data-reload')) {
            location.reload();
            return true;
        }
        if (b.hasAttribute('data-install-app')) {
            return this.#installAppButton(b, pwa, appleMobile, syncInstallButton);
        }
        if (b.hasAttribute('data-archer-picker')) {
            new ArcherPicker({
                selected: current().look,
                async onSelect(id) {
                    if (ctx.pendingEntry || routeNow() !== '/') return false;
                    try {
                        await mutate((p) => {
                            new ProgressionProfile(p).selectLook(id);
                        });
                        renderMenu();
                        return true;
                    } catch (error) {
                        showStatus(error.message, true);
                        return false;
                    }
                },
            }).open();
            return true;
        }
        if (b.hasAttribute('data-guest-edit')) {
            const guestDialog = document.getElementById('guest-confirm');
            const field = document.getElementById('guest-nickname');
            field.value = guestProfile.get().nickname;
            field.setCustomValidity('');
            ctx.setDialogFocus(b);
            guestDialog.showModal();
            return true;
        }
        return false;
    }
    static #menuReturnState({ current, gearOrigin }, path, from) {
        if (!['/equipment', '/forge'].includes(path)) return null;
        if (from === '/result' && current().lastResult)
            return { raidResultId: current().lastResult.id };
        return ['/equipment', '/forge'].includes(from) ? gearOrigin() : null;
    }

    #navigateFromMenu(path) {
        const ctx = this.#ctx;
        const { menuState, routeNow, routeTo } = ctx;
        if (path === '/dungeons') menuState.selectTier(null);
        if (path === '/equipment' && routeNow() === '/forge') {
            menuState.selectItem(menuState.main);
        }
        const from = routeNow();
        routeTo(path, false, MenuActions.#menuReturnState(ctx, path, from));
    }

    #handleRaidNavigation(b) {
        const ctx = this.#ctx;
        const { menuState, startAttempt, renderMenu, shellContent } = ctx;
        if (b.dataset.nav) {
            this.#navigateFromMenu(b.dataset.nav);
            return true;
        }
        if (b.hasAttribute('data-play')) {
            return startAttempt();
        }
        if (b.dataset.tier) {
            menuState.selectTier(Number(b.dataset.tier));
            renderMenu();
            shellContent.querySelector(`[data-tier="${menuState.tier}"]`)?.focus();
            return true;
        }
        if (b.dataset.enter) {
            return startAttempt(Number(b.dataset.enter));
        }
        return false;
    }
    #handleEquipment(b) {
        const ctx = this.#ctx;
        const { menuState, current, renderMenu, shellContent, gearDialog } = ctx;
        if (b.dataset.slot) {
            menuState.changeSlot(b.dataset.slot, current().equipped[b.dataset.slot]);
            renderMenu();
            shellContent
                .querySelector(`[data-slot="${menuState.slot}"]`)
                ?.focus({ preventScroll: true });
            return true;
        }
        if (b.dataset.gearDetails) {
            const profile = current();
            const selected = ProgressionProfile.itemOf(profile, menuState.item);
            const compare = b.dataset.gearDetails === 'compare' && selected;
            gearDialog.querySelector('h3').textContent = compare
                ? '장비 상세 및 비교'
                : '현재 능력치';
            gearDialog.querySelector('.gear-dialog-scroll').innerHTML = compare
                ? GearMenuView.gearComparison(
                      profile,
                      selected,
                      profile.items.some(
                          (item) =>
                              item.id !== selected.id &&
                              DEFINITIONS[item.defId].slot === menuState.slot,
                      ),
                  )
                : GearMenuView.statsStrip(profile);
            ctx.setDialogFocus(b);
            gearDialog.showModal();
            return true;
        }
        if (b.dataset.item) {
            menuState.selectItem(b.dataset.item);
            renderMenu();
            shellContent
                .querySelector(`[data-item="${menuState.item}"]`)
                ?.focus({ preventScroll: true });
            return true;
        }
        if (b.dataset.donorPage) {
            menuState.viewDonorPage(Number(b.dataset.donorPage));
            renderMenu();
            shellContent.querySelector('[data-donor]')?.focus({ preventScroll: true });
            return true;
        }
        if (b.dataset.equip) {
            return this.#commitGearSelection(b.dataset.equip);
        }
        return false;
    }
    #handleForge(b) {
        const ctx = this.#ctx;
        const { menuState, routeTo, gearOrigin, renderMenu, shellContent } = ctx;
        if (b.dataset.forgeMain) {
            menuState.selectMain(b.dataset.forgeMain);
            routeTo('/forge', false, gearOrigin());
            return true;
        }
        if (b.dataset.donor) {
            menuState.toggleDonor(b.dataset.donor);
            renderMenu();
            const tile = shellContent.querySelector(`[data-donor="${b.dataset.donor}"]`);
            tile?.focus({ preventScroll: true });
            tile?.scrollIntoView({ block: 'nearest' });
            return true;
        }
        if (b.hasAttribute('data-clear-donor')) {
            const previous = menuState.donor;
            menuState.reconcileDonor(null);
            renderMenu();
            shellContent
                .querySelector(`[data-donor="${previous}"]`)
                ?.focus({ preventScroll: true });
            return true;
        }
        if (b.hasAttribute('data-confirm-forge')) {
            this.#confirmForge();
            return true;
        }
        return false;
    }
    #confirmForge() {
        const ctx = this.#ctx;
        const { current, menuState } = ctx;
        const m = ProgressionProfile.itemOf(current(), menuState.main),
            d = ProgressionProfile.itemOf(current(), menuState.donor);
        if (!m || !d) return;
        const { remaining } = EquipmentFusion.fusionSlots(m);
        const rows = EquipmentFusion.previewFusion(m, d);
        if (!remaining || !rows.length || ProgressionProfile.equipped(current(), d.id)) return;
        const dialog = document.getElementById('forge-confirm');
        dialog.querySelector('p').textContent =
            `${DEFINITIONS[d.defId].name} 1개를 소모해요. 남은 합성 횟수 ${remaining} → ${remaining - 1}회.`;
        dialog.querySelector('.forge-confirm-stats').innerHTML = GearMenuView.fusionStatRows(
            rows,
            DEFINITIONS[m.defId],
        );
        ctx.setDialogFocus(document.activeElement);
        dialog.showModal();
    }

    #bindGuestDialog() {
        const ctx = this.#ctx;

        const guestDialog = document.getElementById('guest-confirm');
        const nicknameField = document.getElementById('guest-nickname');
        nicknameField.oninput = () => nicknameField.setCustomValidity('');
        guestDialog.querySelector('[data-cancel]').onclick = () => guestDialog.close();
        guestDialog.addEventListener('close', () => ctx.dialogReturnFocus?.focus());
        this.#guestNodes = { guestDialog, nicknameField };
        guestDialog.querySelector('form').onsubmit = this.#submitGuest.bind(this);
    }
    #submitGuest(event) {
        const { guestProfile, guestLabel } = this.#ctx;
        const { guestDialog, nicknameField } = this.#guestNodes;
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
    }

    #bindForgeDialog() {
        const ctx = this.#ctx;
        const dialog = document.getElementById('forge-confirm');
        this.#forgeDialog = dialog;
        const options = { signal: ctx.signal };
        dialog
            .querySelector('[data-cancel]')
            .addEventListener('click', () => dialog.close(), options);
        dialog.addEventListener('close', () => ctx.dialogReturnFocus?.focus(), options);
        dialog
            .querySelector('[data-commit]')
            .addEventListener('click', this.#commitForge.bind(this), options);
    }
    async #commitForge() {
        const ctx = this.#ctx,
            { mutate, menuState, shellContent, renderMenu, showStatus } = ctx;
        const dialog = this.#forgeDialog;
        if (ctx.busy) return;
        const button = dialog.querySelector('[data-commit]');
        button.disabled = true;
        try {
            const rows = await mutate((p) =>
                new ProgressionProfile(p).fuseItem(menuState.main, menuState.donor),
            );
            dialog.close();
            menuState.finishForge(rows);
            renderMenu();
            shellContent.querySelector('.forge-result')?.focus({ preventScroll: true });
            showStatus('합성 완료 · 재료 1개 소모');
        } catch (e) {
            dialog.close();
            showStatus(e.message, true);
        } finally {
            button.disabled = false;
        }
    }
}
export function mountMenuActions(ctx) {
    new MenuActions(ctx);
}

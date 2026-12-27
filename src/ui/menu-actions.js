import { openArcherPicker } from './archer-picker.js';
import { DEFINITIONS, ProgressionProfile, EquipmentFusion } from '../progression/model.js';
import { GearMenuView } from './menu-gear-views.js';

export function mountMenuActions(ctx) {
    const { shellContent, showStatus } = ctx;
    shellContent.addEventListener(
        'click',
        async (event) => {
            const button = event.target.closest('button');
            if (!button || button.disabled || ctx.busy || ctx.pendingEntry) return;
            try {
                await (handleUtilities(button, ctx) ||
                    handleRaidNavigation(button, ctx) ||
                    handleEquipment(button, ctx) ||
                    handleForge(button, ctx));
            } catch (error) {
                showStatus(error.message, true);
            }
        },
        { signal: ctx.signal },
    );
    if (ctx.guestProfile) bindGuestDialog(ctx);
    bindForgeDialog(ctx);
}
async function installAppButton(button, pwa, appleMobile, syncInstallButton) {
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

async function commitGearSelection(id, { mutate, showStatus, renderMenu }) {
    await mutate((p) => new ProgressionProfile(p).equipItem(id));
    showStatus('장착 완료');
    renderMenu();
    document.getElementById('gear-compare-title')?.focus({ preventScroll: true });
}
function handleUtilities(b, ctx) {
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
        return installAppButton(b, pwa, appleMobile, syncInstallButton);
    }
    if (b.hasAttribute('data-archer-picker')) {
        openArcherPicker({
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
        });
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
function menuReturnState({ current, gearOrigin }, path, from) {
    if (!['/equipment', '/forge'].includes(path)) return null;
    if (from === '/result' && current().lastResult)
        return { raidResultId: current().lastResult.id };
    return ['/equipment', '/forge'].includes(from) ? gearOrigin() : null;
}

function navigateFromMenu(path, ctx) {
    const { menuState, routeNow, routeTo } = ctx;
    if (path === '/dungeons') menuState.tier = null;
    if (path === '/equipment' && routeNow() === '/forge') {
        menuState.item = menuState.main;
    }
    const from = routeNow();
    routeTo(path, false, menuReturnState(ctx, path, from));
}

function handleRaidNavigation(b, ctx) {
    const { menuState, startAttempt, renderMenu, shellContent } = ctx;
    if (b.dataset.nav) {
        navigateFromMenu(b.dataset.nav, ctx);
        return true;
    }
    if (b.hasAttribute('data-play')) {
        return startAttempt();
    }
    if (b.dataset.tier) {
        menuState.tier = Number(b.dataset.tier);
        renderMenu();
        shellContent.querySelector(`[data-tier="${menuState.tier}"]`)?.focus();
        return true;
    }
    if (b.dataset.enter) {
        return startAttempt(Number(b.dataset.enter));
    }
    return false;
}
function handleEquipment(b, ctx) {
    const { menuState, current, renderMenu, shellContent, gearDialog } = ctx;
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
        return true;
    }
    if (b.dataset.gearDetails) {
        const profile = current();
        const selected = ProgressionProfile.itemOf(profile, menuState.item);
        const compare = b.dataset.gearDetails === 'compare' && selected;
        gearDialog.querySelector('h3').textContent = compare ? '장비 상세 및 비교' : '현재 능력치';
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
        menuState.item = b.dataset.item;
        renderMenu();
        shellContent
            .querySelector(`[data-item="${menuState.item}"]`)
            ?.focus({ preventScroll: true });
        return true;
    }
    if (b.dataset.donorPage) {
        menuState.donorPage = Number(b.dataset.donorPage);
        renderMenu();
        shellContent.querySelector('[data-donor]')?.focus({ preventScroll: true });
        return true;
    }
    if (b.dataset.equip) {
        return commitGearSelection(b.dataset.equip, ctx);
    }
    return false;
}
function handleForge(b, ctx) {
    const { menuState, routeTo, gearOrigin, renderMenu, shellContent } = ctx;
    if (b.dataset.forgeMain) {
        menuState.main = b.dataset.forgeMain;
        menuState.donor = null;
        menuState.donorPage = 0;
        menuState.forgeResult = null;
        routeTo('/forge', false, gearOrigin());
        return true;
    }
    if (b.dataset.donor) {
        menuState.donor = menuState.donor === b.dataset.donor ? null : b.dataset.donor;
        menuState.forgeResult = null;
        renderMenu();
        const tile = shellContent.querySelector(`[data-donor="${b.dataset.donor}"]`);
        tile?.focus({ preventScroll: true });
        tile?.scrollIntoView({ block: 'nearest' });
        return true;
    }
    if (b.hasAttribute('data-clear-donor')) {
        const previous = menuState.donor;
        menuState.donor = null;
        renderMenu();
        shellContent.querySelector(`[data-donor="${previous}"]`)?.focus({ preventScroll: true });
        return true;
    }
    if (b.hasAttribute('data-confirm-forge')) {
        confirmForge(ctx);
        return true;
    }
    return false;
}
function confirmForge(ctx) {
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

function bindGuestDialog(ctx) {
    const { guestProfile, guestLabel } = ctx;
    const guestDialog = document.getElementById('guest-confirm');
    const nicknameField = document.getElementById('guest-nickname');
    nicknameField.oninput = () => nicknameField.setCustomValidity('');
    guestDialog.querySelector('[data-cancel]').onclick = () => guestDialog.close();
    guestDialog.addEventListener('close', () => ctx.dialogReturnFocus?.focus());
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
}

function bindForgeDialog(ctx) {
    const { mutate, menuState, shellContent, renderMenu, showStatus } = ctx;
    const dialog = document.getElementById('forge-confirm');
    const options = { signal: ctx.signal };
    dialog.querySelector('[data-cancel]').addEventListener('click', () => dialog.close(), options);
    dialog.addEventListener('close', () => ctx.dialogReturnFocus?.focus(), options);
    dialog.querySelector('[data-commit]').addEventListener(
        'click',
        async () => {
            if (ctx.busy) return;
            const button = dialog.querySelector('[data-commit]');
            button.disabled = true;
            try {
                const rows = await mutate((p) =>
                    new ProgressionProfile(p).fuseItem(menuState.main, menuState.donor),
                );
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
        },
        options,
    );
}

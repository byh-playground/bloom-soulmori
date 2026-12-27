import { DEFINITIONS, ProgressionProfile } from '../progression/model.js';
import { GearMenuView } from './menu-gear-views.js';

export class RewardComparisonDialog {
    constructor(tile, ctx) {
        this.#tile = tile;
        this.#ctx = ctx;
    }
    #tile;
    #ctx;
    #equipContext;
    showRewardComparison() {
        const tile = this.#tile,
            ctx = this.#ctx;
        const { current, gearDialog } = ctx;
        const profile = current();
        const id = tile.dataset.reward;
        const selected = ProgressionProfile.itemOf(profile, id);
        if (!selected || !profile.lastResult?.items.includes(id)) return;
        const dialog = gearDialog;
        const content = dialog.querySelector('.gear-dialog-scroll');
        const actions = dialog.querySelector('.detail-actions');
        const worn = ProgressionProfile.equipped(profile, id);
        ctx.setDialogFocus(tile);
        dialog.querySelector('h3').textContent = worn ? '장착한 보상' : '보상 장비 비교';
        content.innerHTML = GearMenuView.gearComparison(profile, selected, null);
        if (!worn && !profile.run && !ctx.changedElsewhere) {
            const equip = document.createElement('button');
            equip.type = 'button';
            equip.className = 'primary';
            equip.textContent = '바로 장착';
            actions.append(equip);
            dialog.addEventListener('close', () => equip.remove(), { once: true });
            this.#equipContext = { id, selected, dialog, actions, equip };
            equip.onclick = () => this.#equip();
        }
        dialog.showModal();
        content.scrollTop = 0;
    }

    async #equip() {
        const tile = this.#tile,
            ctx = this.#ctx;
        const { current, mutate, showStatus, rewardTile } = ctx;
        const { id, selected, dialog, actions, equip } = this.#equipContext;
        if (ctx.busy || ctx.pendingEntry) return;
        const close = actions.querySelector('[type="submit"]');
        const preventCancel = (event) => event.preventDefault();
        dialog.addEventListener('cancel', preventCancel);
        close.disabled = equip.disabled = true;
        try {
            await mutate((p) => new ProgressionProfile(p).equipItem(id));
            const list = tile.closest('.result-items');
            list.innerHTML = current()
                .lastResult.items.map((rewardId) => ProgressionProfile.itemOf(current(), rewardId))
                .filter(Boolean)
                .map(rewardTile)
                .join('');
            ctx.setDialogFocus(list.querySelector(`[data-reward="${id}"]`));
            showStatus(`${DEFINITIONS[selected.defId].name} 장착 완료`);
        } catch (error) {
            if (error.kind === 'conflict') ctx.noteConflict();
            showStatus(error.message, true);
        } finally {
            close.disabled = false;
            dialog.removeEventListener('cancel', preventCancel);
            dialog.close();
        }
    }
}
export function showRewardComparison(tile, ctx) {
    return new RewardComparisonDialog(tile, ctx).showRewardComparison();
}

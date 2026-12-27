// Keep projected labels anchored at the origin and only move the composited layer.
export class ScreenLabel {
    static projectLabel(entry, point) {
        const x = Math.round((point.x + 1) * innerWidth * 0.5);
        const y = Math.round((1 - point.y) * innerHeight * 0.5);
        if (entry.x === x && entry.y === y) return;
        entry.x = x;
        entry.y = y;
        entry.label.style.transform = `translate3d(${x}px,${y}px,0) translate(-50%, -100%)`;
    }

    constructor(label) {
        this.label = label;
    }
    project(point) {
        ScreenLabel.projectLabel(this, point);
    }
    updateIdentity(body, style) {
        if (this.style === style && this.nickname === body.nickname) return;
        this.label.textContent = style ? style.marker + ' · ' + body.nickname : body.nickname;
        this.label.style.color = style?.color ?? '';
        this.style = style;
        this.nickname = body.nickname;
    }
}
export const projectLabel = ScreenLabel.projectLabel;
export class OnlineNameLabels {
    #names = new Map();
    #beacons = [];
    #ports;
    constructor(layer, point, rescueRadius) {
        this.#ports = { layer, point, rescueRadius };
    }
    #paintName(entry, body, point, camera, beacons, rescueRadius) {
        const hidden =
            !body.root.visible ||
            body.hp <= 0 ||
            beacons.some(
                (anchor) =>
                    Math.hypot(anchor.x - body.root.position.x, anchor.z - body.root.position.z) <=
                    rescueRadius,
            );
        entry.label.toggleAttribute('hidden', hidden);
        if (hidden) return;
        point.copy(body.root.position);
        point.y += 2.8;
        entry.project(point.project(camera));
    }

    getLabel(id) {
        const { layer } = this.#ports;
        let entry = this.#names.get(id);
        if (!entry) {
            entry = new ScreenLabel(document.createElement('span'));
            layer.append(entry.label);
            this.#names.set(id, entry);
        }
        return entry;
    }
    #removeMissing(players) {
        for (const [id, { label }] of this.#names) {
            if (players.has(id)) continue;
            label.remove();
            this.#names.delete(id);
        }
    }
    syncNames(players, localPlayerId, owners, camera) {
        const { point, rescueRadius } = this.#ports;
        this.#beacons.length = 0;
        for (const body of players.values())
            if (body.participant.phase === 'eliminated' && body.deathOrigin)
                this.#beacons.push(body.deathOrigin);
        this.#removeMissing(players);
        for (const [id, body] of players) {
            if (id === localPlayerId) continue;
            const entry = this.getLabel(id);
            entry.updateIdentity(body, owners.get(body.id));
            this.#paintName(entry, body, point, camera, this.#beacons, rescueRadius);
        }
    }
}

export function createOnlineNameLabels(...args) {
    const owner = new OnlineNameLabels(...args);
    return owner.syncNames.bind(owner);
}
export class RaidRecoveryCard {
    #args;
    #nodes;
    constructor(...args) {
        this.#args = args;
    }
    showRaidRecovery() {
        const [loading, status, failed, onLeave, onAbandon] = this.#args;
        const template = document.getElementById('raid-load-recovery');
        const card = template.content.firstElementChild.cloneNode(true);
        const label = card.querySelector('[data-recovery-copy]');
        const back = card.querySelector('[data-recovery-back]');
        const retry = card.querySelector('[data-recovery-retry]');
        const abandon = card.querySelector('[data-recovery-abandon]');
        label.textContent = status;
        back.hidden = !failed || Boolean(onAbandon);
        retry.hidden = abandon.hidden = !failed || !onAbandon;
        loading.replaceChildren(card);
        if (!failed) return;
        if (!onAbandon) {
            back.onclick = onLeave;
            back.focus();
            return;
        }

        this.#nodes = { retry, abandon, label, onAbandon };
        retry.onclick = () => location.reload();
        abandon.onclick = () => this.#abandon();
        retry.focus();
    }
    async #abandon() {
        const { retry, abandon, label, onAbandon } = this.#nodes;
        retry.disabled = abandon.disabled = true;
        label.textContent = '레이드를 정리하는 중…';
        try {
            await onAbandon();
        } catch {
            // Keep the old ticket until progression has actually been saved.
            label.textContent = '레이드를 정리하지 못했어요. 다시 시도해 주세요.';
            retry.disabled = abandon.disabled = false;
            abandon.focus();
        }
    }
}
export function showRaidRecovery(...args) {
    return new RaidRecoveryCard(...args).showRaidRecovery();
}

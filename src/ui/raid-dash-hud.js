import { HudDom } from './raid-hud-dom.js';
import { RaidNumbers } from './numbers.js';
import { time } from '../raid/simulation/rules.js';

const dashLabels = {
    ready: '준비',
    eliminated: '전사',
    reviving: '부활 중',
    air: '밀려남',
    landing: '착지 중',
    dashing: '회피 중',
    waiting: '대기',
};

class DashChargePulse {
    #ports;
    #lastDashPlayer = null;
    #lastDashCharges = 0;
    #lastDashAlive = false;
    #chargePulse = [];
    constructor(dash, status) {
        const reducedDashMotion = matchMedia('(prefers-reduced-motion: reduce)');
        this.#ports = { dash, status, reducedDashMotion };
    }
    pulse(player, charged, live) {
        const { dash, status, reducedDashMotion } = this.#ports;
        const alive = player.hp > 0;
        const refilled =
            live &&
            this.#lastDashPlayer === player &&
            this.#lastDashAlive &&
            alive &&
            charged > this.#lastDashCharges;
        this.#lastDashPlayer = player;
        this.#lastDashAlive = alive;
        this.#lastDashCharges = charged;
        if (!live || refilled) {
            for (const animation of this.#chargePulse) animation.cancel();
            this.#chargePulse = [];
        }
        if (refilled && !reducedDashMotion.matches) {
            this.#chargePulse = [dash, status].map((target) =>
                target.animate(
                    [{}, { offset: 0.4, transform: 'scale(1.08)', filter: 'brightness(1.45)' }, {}],
                    { duration: 250, easing: 'ease-out', id: 'dash-charge-refilled' },
                ),
            );
        }
    }
}

export class RaidDashHud {
    static #dashState(player, ready) {
        if (ready) return 'ready';
        if (player.hp <= 0)
            return player.participant.phase === 'eliminated' ? 'eliminated' : 'reviving';
        if (player.airborne) return 'air';
        if (player.landing > 0) return 'landing';
        if (player.dashRemaining > 0) return 'dashing';
        return player.dashCooldown > 0 ? 'cooldown' : 'waiting';
    }

    static #dashCaption(slots, charged, ready, state, remainingMs) {
        if (slots > 1 && (ready || state === 'cooldown')) return `${charged}/${slots}`;
        if (state === 'cooldown') return RaidNumbers.seconds(remainingMs);
        return dashLabels[state];
    }

    #ports;
    constructor(byId, root) {
        const status = byId('player-status-tag');
        const dash = byId('dash-button');
        const caption = byId('dash-caption');
        const actionLabel = byId('dash-action-label');
        const meter = byId('dash-meter');
        const pulse = new DashChargePulse(dash, status);
        this.#ports = { root, status, dash, caption, actionLabel, meter, pulse };
    }
    updateDash(player, ready, live, resonanceReady) {
        const { root, status, dash, caption, actionLabel, meter, pulse } = this.#ports;
        const remainingMs = time.remainingMs(player.dashCooldown);
        const state = RaidDashHud.#dashState(player, ready);
        if (root.dataset.dash !== state) {
            root.dataset.dash = state;
        }
        const slots = player.dash.charges;
        const charged = player.dashCharges;
        pulse.pulse(player, charged, live);
        dash.toggleAttribute('data-multi-charge', slots > 1);
        const label = RaidDashHud.#dashCaption(slots, charged, ready, state, remainingMs);
        dash.toggleAttribute('data-resonance', resonanceReady);
        const ariaDisabled = String(!ready && !resonanceReady);
        if (dash.getAttribute('aria-disabled') !== ariaDisabled)
            dash.setAttribute('aria-disabled', ariaDisabled);
        HudDom.setText(actionLabel, resonanceReady ? '공명' : '대시');
        if (resonanceReady) {
            dash.setAttribute('aria-label', '영혼 공명');
            HudDom.setText(caption, '발동');
            HudDom.setText(status, '영혼 공명 · Space');
            return;
        }
        dash.setAttribute('aria-label', slots > 1 ? `대시 ${player.dashCharges}/${slots}` : '대시');
        HudDom.setText(caption, label);
        HudDom.setText(status, ready || state === 'cooldown' ? '대시 ' + label : label);
        const progress = remainingMs > 0 ? 1 - remainingMs / player.dash.cooldownMs : 0;
        const fill = slots > 1 ? (player.dashCharges + progress) / slots : ready ? 1 : progress;
        const width = Math.max(0, fill) * 100 + '%';
        meter.style.width = width;
        dash.style.setProperty('--ready', width);
    }
}

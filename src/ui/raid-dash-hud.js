import { setText, seconds } from './raid-hud-dom.js';
import { time } from '../raid/simulation/rules.js';

function dashState(player, ready) {
    if (ready) return 'ready';
    if (player.hp <= 0)
        return player.participant.phase === 'eliminated' ? 'eliminated' : 'reviving';
    if (player.airborne) return 'air';
    if (player.landing > 0) return 'landing';
    if (player.dashRemaining > 0) return 'dashing';
    return player.dashCooldown > 0 ? 'cooldown' : 'waiting';
}

const dashLabels = {
    ready: '준비',
    eliminated: '전사',
    reviving: '부활 중',
    air: '밀려남',
    landing: '착지 중',
    dashing: '회피 중',
    waiting: '대기',
};

function dashCaption(slots, charged, ready, state, remainingMs) {
    if (slots > 1 && (ready || state === 'cooldown')) return `${charged}/${slots}`;
    if (state === 'cooldown') return seconds(remainingMs);
    return dashLabels[state];
}

function createChargePulse(dash, status) {
    const reducedDashMotion = matchMedia('(prefers-reduced-motion: reduce)');
    let lastDashPlayer = null,
        lastDashCharges = 0,
        lastDashAlive = false,
        chargePulse = [];
    return function pulse(player, charged, live) {
        const alive = player.hp > 0;
        const refilled =
            live &&
            lastDashPlayer === player &&
            lastDashAlive &&
            alive &&
            charged > lastDashCharges;
        lastDashPlayer = player;
        lastDashAlive = alive;
        lastDashCharges = charged;
        if (!live || refilled) {
            for (const animation of chargePulse) animation.cancel();
            chargePulse = [];
        }
        if (refilled && !reducedDashMotion.matches) {
            chargePulse = [dash, status].map((target) =>
                target.animate(
                    [{}, { offset: 0.4, transform: 'scale(1.08)', filter: 'brightness(1.45)' }, {}],
                    { duration: 250, easing: 'ease-out', id: 'dash-charge-refilled' },
                ),
            );
        }
    };
}

export function createDashHud(byId, root) {
    const status = byId('player-status-tag');
    const dash = byId('dash-button');
    const caption = byId('dash-caption');
    const actionLabel = byId('dash-action-label');
    const meter = byId('dash-meter');
    const pulse = createChargePulse(dash, status);
    return function updateDash(player, ready, live, resonanceReady) {
        const remainingMs = time.remainingMs(player.dashCooldown);
        const state = dashState(player, ready);
        if (root.dataset.dash !== state) {
            root.dataset.dash = state;
        }
        const slots = player.dash.charges;
        const charged = player.dashCharges;
        pulse(player, charged, live);
        dash.toggleAttribute('data-multi-charge', slots > 1);
        const label = dashCaption(slots, charged, ready, state, remainingMs);
        dash.toggleAttribute('data-resonance', resonanceReady);
        const ariaDisabled = String(!ready && !resonanceReady);
        if (dash.getAttribute('aria-disabled') !== ariaDisabled)
            dash.setAttribute('aria-disabled', ariaDisabled);
        setText(actionLabel, resonanceReady ? '공명' : '대시');
        if (resonanceReady) {
            dash.setAttribute('aria-label', '영혼 공명');
            setText(caption, '발동');
            setText(status, '영혼 공명 · Space');
            return;
        }
        dash.setAttribute('aria-label', slots > 1 ? `대시 ${player.dashCharges}/${slots}` : '대시');
        setText(caption, label);
        setText(status, ready || state === 'cooldown' ? '대시 ' + label : label);
        const progress = remainingMs > 0 ? 1 - remainingMs / player.dash.cooldownMs : 0;
        const fill = slots > 1 ? (player.dashCharges + progress) / slots : ready ? 1 : progress;
        const width = Math.max(0, fill) * 100 + '%';
        meter.style.width = width;
        dash.style.setProperty('--ready', width);
    };
}

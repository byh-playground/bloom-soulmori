import { DUNGEON } from '../raid/simulation/rules.js';
import { bossForTier } from '../raid/boss-roster.js';
import { createBossHud, prepareBossCall } from './raid-boss-hud.js';
import { RescueBeacon } from './main-souls.js';

// Browser compositing and WebGL have separate first-use costs. Submit the
// fill, hit and timer layers underneath the loader before starting the socket.
export async function prepareRaidOverlay(loading) {
    if (document.hidden) return;
    const hud = document.getElementById('hud');
    const samples = document.createElement('div');
    samples.inert = true;
    samples.className = 'raid-overlay-samples';
    samples.innerHTML = `<div class="comic-pop boss-hit-pop">0123456789</div>
        <div class="comic-pop">본체 복귀!</div>
        <div class="soul-timer" data-tone="mine" data-owner="◆"><i></i></div>`;
    RescueBeacon.prepareRescueMarker(samples);
    document.body.append(samples);
    const result = document.getElementById('raid-result');
    const previous = hud.inert;
    const previousResult = { hidden: result.hidden, inert: result.inert };
    hud.inert = true;
    loading.classList.add('preparing-raid');
    try {
        await prepareBossCall(hud);
        // This dialog has its own full-screen compositor pass. Paint the live
        // layer behind the loader without focus, announcements or reward writes.
        result.inert = true;
        result.hidden = false;
        // Paint the initial layers and the first animated composite. Bound
        // waiting if a background tab stops receiving animation frames.
        await new Promise((resolve) => {
            let remaining = 3;
            let id = requestAnimationFrame(paint);
            const timer = setTimeout(done, 600);
            function paint() {
                if (--remaining) id = requestAnimationFrame(paint);
                else done();
            }
            function done() {
                cancelAnimationFrame(id);
                clearTimeout(timer);
                resolve();
            }
        });
    } finally {
        samples.remove();
        loading.classList.remove('preparing-raid');
        hud.inert = previous;
        Object.assign(result, previousResult);
    }
}

import { createDashHud } from './raid-dash-hud.js';
import { createRaidPlayerHud } from './raid-player-hud.js';
import { setText, seconds } from './raid-hud-dom.js';
// Only the first volley tips are remembered. The current world always decides
// whether a movement cue is safe, including on reconnect or rollback.
export function createRaidGuidance(firstRaid, scatterEvery) {
    let explainBow = firstRaid;
    let explainSoul = firstRaid;
    return function guidance({ player, inRange, hasRemnants, souls, ready, outcome }, danger) {
        const { participant } = player;
        if (outcome || player.id < 0 || participant.phase === 'eliminated') return '';
        if (souls > 0 || player.lastShotScatter) explainBow = false;
        if (soulTipSeen(souls, player)) explainSoul = false;
        if (player.hp <= 0) return '내 영혼이 함께 싸워요';
        if (hasRemnants) return danger ? '' : rescueTip(ready);
        if (!inRange) return danger ? '' : '사거리 밖 · 다가가면 자동 사격';
        if (explainSoul && souls)
            return `영혼이 최대 ${seconds(participant.profile.soulDurationMs)} 함께 싸워요`;
        if (explainBow) {
            const { every = scatterEvery, attack = '확산' } = player.specialty ?? {};
            return `이동해도 자동 사격 · ${every}타마다 ${attack}`;
        }
        return '';
    };
}

function rescueTip(ready) {
    return ready ? '◆ 내 영혼체만 회수 · 대시로 더 멀리' : '◆ 내 영혼체에 다가가 회수';
}

function soulTipSeen(souls, player) {
    return souls > 1 || (souls && player.hp > 0 && player.lastShotScatter);
}

function createRaidClock(byId) {
    const timer = byId('raid-timer');
    return function updateClock(remainingMs = DUNGEON.raidLimitMs) {
        const secondsLeft = Math.max(0, Math.ceil(remainingMs / 1000));
        const minutes = String(Math.floor(secondsLeft / 60)).padStart(2, '0');
        const seconds = String(secondsLeft % 60).padStart(2, '0');
        setText(timer, `${minutes}:${seconds}`);
        timer.parentElement.classList.toggle('urgent', secondsLeft <= 30);
    };
}

function createSpectatorHud(byId, root, onNextSpectator) {
    const spectatorPanel = byId('spectator-panel');
    const spectatorName = byId('spectator-name');
    const nextSpectator = byId('spectator-next');
    const rescuePercent = byId('rescue-percent');
    const rescueFill = byId('rescue-fill');
    byId('rescue-instruction').textContent =
        `동료가 내 영혼 곁에 ${DUNGEON.rescueMs / 1000}초 머물면 부활 ${DUNGEON.maxRevives}회 회복`;
    nextSpectator.onclick = onNextSpectator;
    return function updateSpectator(eliminated, spectating) {
        root.classList.toggle('spectating', eliminated);
        spectatorPanel.toggleAttribute('hidden', !eliminated);
        if (!eliminated) return;
        nextSpectator.toggleAttribute('hidden', !(spectating?.count > 1 && onNextSpectator));
        setText(spectatorName, spectating?.name || '동료 대기 중');
        const percent = Math.floor((spectating?.progress ?? 0) * 100) + '%';
        setText(rescuePercent, percent);
        rescueFill.style.width = percent;
    };
}

// Render the current world, including a restored checkpoint. No timers or input prediction here.
export function createRaidHud({
    boss,
    combat,
    dungeonTier,
    weapon,
    online,
    firstRaid,
    onNextSpectator,
}) {
    const bossInfo = bossForTier(dungeonTier);
    const guidance = createRaidGuidance(firstRaid, combat.scatterEvery);
    const byId = (id) => document.getElementById(id);
    const root = byId('hud');
    const updateBoss = createBossHud(byId, boss, combat, bossInfo);
    const updateDash = createDashHud(byId, root);
    const updatePlayer = createRaidPlayerHud(byId, root, combat);
    const updateClock = createRaidClock(byId);
    const updateSpectator = createSpectatorHud(byId, root, onNextSpectator);
    const guide = byId('raid-guide');
    const soulCount = byId('soul-count');
    const party = byId('swarm-count');
    byId('player-lv-text').textContent = weapon;
    root.querySelector('.boss-header strong').textContent = bossInfo.name;
    byId('raid-stage').textContent = dungeonTier + '단계';
    byId('raid-mode').textContent = online ? '연결 중' : '로컬';

    return function render(state) {
        const { player, ready, fighters, activeSouls, souls, outcome } = state;
        const eliminated = player.participant.phase === 'eliminated' && !outcome;
        updateClock(state.remainingMs);
        updateSpectator(eliminated, state.spectating);
        const danger = updateBoss(
            outcome,
            ready,
            eliminated,
            state.personalWarning ?? true,
            state.markedSeeds,
        );
        updateDash(player, ready, state.animateDashCharge, Boolean(state.resonanceReady));
        updatePlayer(player);
        setText(party, online ? `${fighters}명` : `전력 ${fighters}`);
        soulCount.toggleAttribute('hidden', souls === 0);
        setText(soulCount, `영혼 ${activeSouls}/${souls}`);
        guide.classList.toggle(
            'soul-tip',
            player.hp <= 0 || state.hasRemnants || (souls > 0 && state.inRange),
        );
        setText(guide, guidance(state, danger));
    };
}

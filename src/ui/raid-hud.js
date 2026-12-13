import { integerText } from './numbers.js';
import { RESONANCE } from '../raid/resonance.js';
import { DUNGEON, time } from '../raid/rules.js';
import { bossForTier } from '../raid/boss-roster.js';
import { prepareRescueMarker } from './main-souls.js';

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
    prepareRescueMarker(samples);
    document.body.append(samples);
    const previous = hud.inert;
    hud.inert = true;
    loading.classList.add('preparing-raid');
    try {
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
    }
}

function setText(element, text) {
    if (element.textContent !== text) element.textContent = text;
}

function pips(id, count) {
    const row = document.getElementById(id);
    return Array.from({ length: count }, () => row.appendChild(document.createElement('i')));
}

function seconds(remainingMs) {
    return Math.max(0, Math.ceil(remainingMs / 1000)) + '초';
}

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

function isCharge(form, action) {
    return action?.kind === 'LEAP' && (form === 'boar' || form === 'twins');
}

const rangedAdvice = {
    bear: '원 밖으로!',
    boar: '옆으로 피하세요!',
    toad: '앞뒤로 피하세요!',
    wyvern: '옆으로 피하세요!',
    twins: '두 원 밖으로!',
    storm: '대각선으로!',
};
function attackCue(form, action, pattern, ready) {
    if (action.kind === 'BOLT') return pattern.name + ' · ' + rangedAdvice[form];
    if (action.kind === 'LEAP') {
        if (isCharge(form, action))
            return pattern.name + (ready ? ' · 돌진에 맞춰 대시!' : ' · 경로 밖으로!');
        if (form === 'wyvern' || form === 'storm') return pattern.name + ' · 착지점 밖으로!';
    }
    if (action.kind === 'SPIN' && (form === 'toad' || form === 'storm'))
        return pattern.name + (ready ? ' · 파동을 뚫고 대시!' : ' · 파동 밖으로!');
    if (action.rising) return '기상 반격 · 물러나세요!';
    if (pattern.turns > 1) return pattern.name + ' · 멀리 벗어나세요!';
    if (pattern.turns) return pattern.name + (ready ? ' · 스칠 때 대시!' : ' · 물러나세요!');
    if (action.kind === 'SLAM' && ready) return pattern.name + ' · 원 밖으로 대시!';
    return pattern.name + ' · 원 밖으로!';
}

// Only the first volley tips are remembered. The current world always decides
// whether a movement cue is safe, including on reconnect or rollback.
export function createRaidGuidance(firstRaid, scatterEvery) {
    let explainBow = firstRaid;
    let explainSoul = firstRaid;
    return function guidance({ player, inRange, hasRemnants, souls, ready, outcome }, danger) {
        const { participant } = player;
        if (outcome || player.id < 0 || participant.phase === 'eliminated') return '';
        if (souls > 0 || player.lastShotScatter) explainBow = false;
        if (souls > 1 || (souls && player.hp > 0 && player.lastShotScatter)) explainSoul = false;
        if (player.hp <= 0) return '내 영혼이 함께 싸워요';
        if (hasRemnants) {
            if (danger) return '';
            return ready ? '◆ 내 영혼체만 회수 · 대시로 더 멀리' : '◆ 내 영혼체에 다가가 회수';
        }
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
    const { form, name, phases } = bossForTier(dungeonTier);
    const guidance = createRaidGuidance(firstRaid, combat.scatterEvery);
    const byId = (id) => document.getElementById(id);
    const root = byId('hud');
    const bossHp = byId('boss-hp-fill');
    const bossPercent = byId('boss-hp-text');
    const phase = byId('boss-phase-tag');
    const seedCount = document.createElement('span');
    seedCount.className = 'boss-seed-count';
    seedCount.hidden = true;
    phase.after(seedCount);
    const call = byId('boss-call');
    const callText = call.querySelector('span');
    const variantTag = document.createElement('b');
    variantTag.className = 'attack-variant';
    callText.before(variantTag);
    const stagger = byId('stagger-fill');
    const staggerMeter = stagger.parentElement;
    const armor = pips('armor-pips', boss.armorChunks.length);
    const shots = pips('shot-pips', Math.max(5, combat.scatterEvery));
    const lives = pips('life-pips', DUNGEON.maxRevives);
    const hp = byId('player-hp-bar');
    const hpLabel = byId('hp-label');
    const hpValue = byId('player-hp-text');
    const shieldValue = byId('player-shield');
    const lifeCount = byId('life-count');
    const soulCount = byId('soul-count');
    const party = byId('swarm-count');
    const timer = byId('raid-timer');
    const spectatorPanel = byId('spectator-panel');
    const spectatorName = byId('spectator-name');
    const nextSpectator = byId('spectator-next');
    const rescuePercent = byId('rescue-percent');
    const rescueFill = byId('rescue-fill');
    byId('rescue-instruction').textContent =
        `동료가 내 영혼 곁에 ${DUNGEON.rescueMs / 1000}초 머물면 부활 ${DUNGEON.maxRevives}회 회복`;
    nextSpectator.onclick = onNextSpectator;
    const guide = byId('raid-guide');
    const status = byId('player-status-tag');
    const dash = byId('dash-button');
    const caption = byId('dash-caption');
    const actionLabel = byId('dash-action-label');
    const resonanceGauge = byId('resonance-gauge');
    resonanceGauge.max = RESONANCE.volleys;
    const meter = byId('dash-meter');
    const reducedDashMotion = matchMedia('(prefers-reduced-motion: reduce)');
    let lastDashPlayer = null,
        lastDashCharges = 0,
        lastDashAlive = false,
        chargePulse = [];
    byId('player-lv-text').textContent = weapon;
    root.querySelector('.boss-header strong').textContent = name;
    byId('raid-stage').textContent = dungeonTier + '단계';
    byId('raid-mode').textContent = online ? '연결 중' : '로컬';

    function updateClock(remainingMs = DUNGEON.raidLimitMs) {
        const secondsLeft = Math.max(0, Math.ceil(remainingMs / 1000));
        const minutes = String(Math.floor(secondsLeft / 60)).padStart(2, '0');
        const seconds = String(secondsLeft % 60).padStart(2, '0');
        setText(timer, `${minutes}:${seconds}`);
        timer.parentElement.classList.toggle('urgent', secondsLeft <= 30);
    }

    function updateSpectator(eliminated, spectating) {
        root.classList.toggle('spectating', eliminated);
        spectatorPanel.toggleAttribute('hidden', !eliminated);
        if (!eliminated) return;
        nextSpectator.toggleAttribute('hidden', !(spectating?.count > 1 && onNextSpectator));
        setText(spectatorName, spectating?.name || '동료 대기 중');
        const percent = Math.floor((spectating?.progress ?? 0) * 100) + '%';
        setText(rescuePercent, percent);
        rescueFill.style.width = percent;
    }

    function updateBoss(outcome, ready, eliminated, personalWarning) {
        const percent = (boss.hp / boss.maxHp) * 100;
        bossHp.style.transform = 'scaleX(' + percent / 100 + ')';
        setText(bossPercent, percent > 0 && percent < 0.5 ? '1% 미만' : integerText(percent) + '%');
        setText(phase, outcome === 'cleared' ? '토벌 완료' : phases[boss.phase2 ? 1 : 0]);
        const down = !outcome && boss.state === 'DOWN';
        const remainingDown = down ? time.remainingMs(boss.downTimer) : 0;
        const progress = Math.min(
            1,
            down
                ? remainingDown / combat.stagger.downMs
                : boss.staggerDamage / (boss.maxHp * combat.stagger.fraction),
        );
        staggerMeter.toggleAttribute('data-exposed', down);
        stagger.style.transform = 'scaleX(' + progress + ')';
        staggerMeter.setAttribute('aria-valuenow', Math.round(progress * 100));
        const meterLabel = down ? '공격 기회 남은 비율' : '자세 붕괴 누적';
        if (staggerMeter.getAttribute('aria-label') !== meterLabel)
            staggerMeter.setAttribute('aria-label', meterLabel);
        let intact = 0;
        armor.forEach((pip, i) => {
            const visible = boss.armorChunks[i].visible;
            if (visible) intact++;
            pip.classList.toggle('broken', !visible);
        });
        byId('armor-pips').setAttribute('aria-label', `갑주 ${intact}/${armor.length}`);

        const action = boss.action;
        const danger =
            action?.phase === 'WINDUP' ||
            (action?.phase === 'ACTIVE' &&
                (!action.landed || combat.bossPatterns[action.kind].turns > 0));
        let message = '';
        if (outcome) message = outcome === 'cleared' ? '보스 토벌 완료!' : '전투 종료';
        else if (eliminated) message = danger ? combat.bossPatterns[action.kind].name : '';
        else if (down)
            message =
                remainingDown <= 400 ? '곧 기상 반격 · 물러날 준비!' : '자세 붕괴 · 집중 공격!';
        else if (isCharge(form, action) && action.phase === 'RECOVER')
            message = '돌진 종료 · 집중 공격!';
        else if (danger) {
            const pattern = combat.bossPatterns[action.kind];
            message = personalWarning ? attackCue(form, action, pattern, ready) : pattern.name;
        }
        call.toggleAttribute('hidden', !message);
        call.classList.toggle('danger', !outcome && danger && personalWarning);
        // Only label the extremes. Actual size and timing are continuous.
        const roll = !outcome && danger ? (action.roll ?? 0.5) : 0.5;
        setText(variantTag, roll < 0.25 ? '속공' : roll > 0.75 ? '광역' : '');
        variantTag.classList.toggle('wide-attack', roll > 0.75);
        setText(callText, message);
        return danger;
    }

    function updateDash(player, ready, live, resonanceReady) {
        const remainingMs = time.remainingMs(player.dashCooldown);
        const state = dashState(player, ready);
        if (root.dataset.dash !== state) {
            root.dataset.dash = state;
        }
        const slots = player.dash.charges;
        const charged = player.dashCharges;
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
        dash.toggleAttribute('data-multi-charge', slots > 1);
        const label =
            slots > 1 && (ready || state === 'cooldown')
                ? `${player.dashCharges}/${slots}`
                : state === 'cooldown'
                  ? seconds(remainingMs)
                  : dashLabels[state];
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
    }

    return function render(state) {
        const { player, ready, fighters, activeSouls, souls, outcome } = state;
        const eliminated = player.participant.phase === 'eliminated' && !outcome;
        updateClock(state.remainingMs);
        updateSpectator(eliminated, state.spectating);
        const danger = updateBoss(outcome, ready, eliminated, state.personalWarning ?? true);
        seedCount.toggleAttribute('hidden', !state.markedSeeds || Boolean(outcome));
        if (!seedCount.hidden) setText(seedCount, `씨앗 ${state.markedSeeds}`);
        updateDash(player, ready, state.animateDashCharge, Boolean(state.resonanceReady));
        const charge = player.resonanceCharge ?? 0;
        if (resonanceGauge.value !== charge) resonanceGauge.value = charge;
        resonanceGauge.parentElement.toggleAttribute('data-charged', charge >= RESONANCE.volleys);
        const down = player.hp <= 0;
        const reviving = player.participant.phase === 'reviving';
        const shield = player.shieldHp;
        const reviveMs = time.remainingMs(player.reviveRemaining);
        const maxHp = integerText(player.maxHp);
        const value = integerText(Math.max(1, player.hp));
        root.classList.toggle('spirit-mode', down);
        setText(hpLabel, down ? '복귀' : 'HP');
        setText(hpValue, down ? (reviving ? seconds(reviveMs) : '전사') : `${value}/${maxHp}`);
        setText(
            shieldValue,
            !down && shield > 0
                ? `보호막 ${integerText(shield, { signed: true, small: true })}`
                : '',
        );
        const fraction = down
            ? reviving
                ? 1 - reviveMs / DUNGEON.reviveMs
                : 0
            : player.hp / player.maxHp;
        hp.style.transform = 'scaleX(' + fraction + ')';
        const revives = player.participant.revivesRemaining;
        lives.forEach((pip, i) => pip.classList.toggle('active', i < revives));
        setText(lifeCount, `${revives}/${lives.length}`);
        const charged = player.lastShotScatter && player.shotCount === 0 && player.recoilAnim > 0.4;
        const every = player.specialty?.every ?? combat.scatterEvery;
        const count = charged ? every : player.shotCount;
        root.classList.toggle('scatter-ready', !down && count === every - 1);
        shots.forEach((pip, i) => {
            pip.toggleAttribute('hidden', i >= every);
            pip.classList.toggle('active', i < count);
            pip.classList.toggle('special', i === every - 1);
        });
        byId('shot-pips').setAttribute(
            'aria-label',
            `${player.specialty?.attack ?? '강화 사격'} ${count}/${every}`,
        );
        setText(party, online ? `${fighters}명` : `전력 ${fighters}`);
        soulCount.toggleAttribute('hidden', souls === 0);
        setText(soulCount, `영혼 ${activeSouls}/${souls}`);
        guide.classList.toggle(
            'soul-tip',
            down || state.hasRemnants || (souls > 0 && state.inRange),
        );
        setText(guide, guidance(state, danger));
    };
}

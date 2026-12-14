import { integerText } from './numbers.js';
import { pips, setText } from './raid-hud-dom.js';
import { time } from '../raid/simulation/rules.js';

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
    const leap = leapCue(form, action, ready);
    if (leap) return pattern.name + leap;
    if (action.kind === 'SPIN' && (form === 'toad' || form === 'storm'))
        return pattern.name + (ready ? ' · 파동을 뚫고 대시!' : ' · 파동 밖으로!');
    if (action.rising) return '기상 반격 · 물러나세요!';
    if (pattern.turns > 1) return pattern.name + ' · 멀리 벗어나세요!';
    if (pattern.turns) return pattern.name + (ready ? ' · 스칠 때 대시!' : ' · 물러나세요!');
    if (action.kind === 'SLAM' && ready) return pattern.name + ' · 원 밖으로 대시!';
    return pattern.name + ' · 원 밖으로!';
}

function leapCue(form, action, ready) {
    if (action.kind !== 'LEAP') return '';
    if (isCharge(form, action)) return ready ? ' · 돌진에 맞춰 대시!' : ' · 경로 밖으로!';
    return form === 'wyvern' || form === 'storm' ? ' · 착지점 밖으로!' : '';
}

function bossMessage({
    outcome,
    eliminated,
    danger,
    action,
    down,
    remainingDown,
    form,
    combat,
    ready,
    personalWarning,
}) {
    if (outcome) return outcome === 'cleared' ? '보스 토벌 완료!' : '전투 종료';
    if (eliminated) return danger ? combat.bossPatterns[action.kind].name : '';
    if (down)
        return remainingDown <= 400 ? '곧 기상 반격 · 물러날 준비!' : '자세 붕괴 · 집중 공격!';
    if (isCharge(form, action) && action.phase === 'RECOVER') return '돌진 종료 · 집중 공격!';
    if (!danger) return '';
    const pattern = combat.bossPatterns[action.kind];
    return personalWarning ? attackCue(form, action, pattern, ready) : pattern.name;
}

function createBossMeters(byId, boss, combat, phases) {
    const bossHp = byId('boss-hp-fill');
    const bossPercent = byId('boss-hp-text');
    const phase = byId('boss-phase-tag');
    const seedCount = document.createElement('span');
    seedCount.className = 'boss-seed-count';
    seedCount.hidden = true;
    phase.after(seedCount);
    const stagger = byId('stagger-fill');
    const staggerMeter = stagger.parentElement;
    const armor = pips('armor-pips', boss.armorChunks.length);
    return function renderMeters(outcome, down, remainingDown, markedSeeds) {
        const percent = (boss.hp / boss.maxHp) * 100;
        bossHp.style.transform = 'scaleX(' + percent / 100 + ')';
        setText(bossPercent, percent > 0 && percent < 0.5 ? '1% 미만' : integerText(percent) + '%');
        setText(phase, outcome === 'cleared' ? '토벌 완료' : phases[boss.phase2 ? 1 : 0]);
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

        seedCount.toggleAttribute('hidden', !markedSeeds || Boolean(outcome));
        if (!seedCount.hidden) setText(seedCount, `씨앗 ${markedSeeds}`);
    };
}

function paintBossCall(call, variantTag, callText, message, danger, roll) {
    call.toggleAttribute('hidden', !message);
    call.classList.toggle('danger', danger);
    setText(variantTag, roll < 0.25 ? '속공' : roll > 0.75 ? '대형' : '');
    variantTag.classList.toggle('wide-attack', roll > 0.75);
    setText(callText, message);
}

function afterBossCallPaint() {
    return new Promise((resolve) => {
        let id = requestAnimationFrame(() => {
            id = requestAnimationFrame(done);
        });
        const timer = setTimeout(done, 300);
        function done() {
            cancelAnimationFrame(id);
            clearTimeout(timer);
            resolve();
        }
    });
}

export async function prepareBossCall(hud) {
    const call = hud.querySelector('#boss-call');
    const variant = call.querySelector('.attack-variant');
    const label = call.querySelector('span');
    const previous = [
        call.hidden,
        call.className,
        variant.className,
        variant.textContent,
        label.textContent,
    ];
    try {
        // Exercise the live node, in its live stacking context, with both styles.
        paintBossCall(call, variant, label, '호박석 던지기', false, 0.5);
        await afterBossCallPaint();
        paintBossCall(call, variant, label, '호박석 던지기 · 원 밖으로!', true, 0.12);
        await afterBossCallPaint();
    } finally {
        [call.hidden, call.className, variant.className, variant.textContent, label.textContent] =
            previous;
    }
}

export function createBossHud(byId, boss, combat, { form, phases }) {
    const updateMeters = createBossMeters(byId, boss, combat, phases);
    const call = byId('boss-call');
    const callText = call.querySelector('span');
    const variantTag = document.createElement('b');
    variantTag.className = 'attack-variant';
    callText.before(variantTag);
    return function updateBoss(outcome, ready, eliminated, personalWarning, markedSeeds) {
        const down = !outcome && boss.state === 'DOWN';
        const remainingDown = down ? time.remainingMs(boss.downTimer) : 0;
        updateMeters(outcome, down, remainingDown, markedSeeds);
        const action = boss.action;
        const danger =
            action?.phase === 'WINDUP' ||
            (action?.phase === 'ACTIVE' &&
                (!action.landed || combat.bossPatterns[action.kind].turns > 0));
        const message = bossMessage({
            outcome,
            eliminated,
            danger,
            action,
            down,
            remainingDown,
            form,
            combat,
            ready,
            personalWarning,
        });
        // Only label the extremes. Actual size and timing are continuous.
        const roll = !outcome && danger ? (action.roll ?? 0.5) : 0.5;
        paintBossCall(
            call,
            variantTag,
            callText,
            message,
            !outcome && danger && personalWarning,
            roll,
        );
        return danger;
    };
}

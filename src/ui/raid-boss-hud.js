import { RaidNumbers } from './numbers.js';
import { HudDom } from './raid-hud-dom.js';
import { time } from '../raid/simulation/rules.js';

const rangedAdvice = {
    bear: '원 밖으로!',
    boar: '옆으로 피하세요!',
    toad: '앞뒤로 피하세요!',
    wyvern: '옆으로 피하세요!',
    twins: '두 원 밖으로!',
    storm: '대각선으로!',
};
class BossMeters {
    #ports;
    static createBossMeters(byId, boss, combat, phases) {
        const bossHp = byId('boss-hp-fill');
        const bossPercent = byId('boss-hp-text');
        const phase = byId('boss-phase-tag');
        const seedCount = document.createElement('span');
        seedCount.className = 'boss-seed-count';
        seedCount.hidden = true;
        phase.after(seedCount);
        const stagger = byId('stagger-fill');
        const staggerMeter = stagger.parentElement;
        const armor = HudDom.pips('armor-pips', boss.armorChunks.length);
        return {
            byId,
            boss,
            combat,
            phases,
            bossHp,
            bossPercent,
            phase,
            seedCount,
            stagger,
            staggerMeter,
            armor,
        };
    }
    constructor(byId, boss, combat, phases) {
        this.#ports = BossMeters.createBossMeters(byId, boss, combat, phases);
    }
    renderMeters(outcome, down, remainingDown, markedSeeds) {
        const {
            byId,
            boss,
            combat,
            phases,
            bossHp,
            bossPercent,
            phase,
            seedCount,
            stagger,
            staggerMeter,
            armor,
        } = this.#ports;
        const percent = (boss.hp / boss.maxHp) * 100;
        bossHp.style.transform = 'scaleX(' + percent / 100 + ')';
        HudDom.setText(
            bossPercent,
            percent > 0 && percent < 0.5 ? '1% 미만' : RaidNumbers.integerText(percent) + '%',
        );
        HudDom.setText(phase, outcome === 'cleared' ? '토벌 완료' : phases[boss.phase2 ? 1 : 0]);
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
        if (!seedCount.hidden) HudDom.setText(seedCount, `씨앗 ${markedSeeds}`);
    }
}

export class BossHud {
    static paintBossCall(call, variantTag, callText, message, danger, roll) {
        call.toggleAttribute('hidden', !message);
        call.classList.toggle('danger', danger);
        HudDom.setText(variantTag, roll < 0.25 ? '속공' : roll > 0.75 ? '대형' : '');
        variantTag.classList.toggle('wide-attack', roll > 0.75);
        HudDom.setText(callText, message);
    }

    static #afterBossCallPaint() {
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

    static async prepareBossCall(hud) {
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
            BossHud.paintBossCall(call, variant, label, '호박석 던지기', false, 0.5);
            await BossHud.#afterBossCallPaint();
            BossHud.paintBossCall(call, variant, label, '호박석 던지기 · 원 밖으로!', true, 0.12);
            await BossHud.#afterBossCallPaint();
        } finally {
            [
                call.hidden,
                call.className,
                variant.className,
                variant.textContent,
                label.textContent,
            ] = previous;
        }
    }

    static #isCharge(form, action) {
        return action?.kind === 'LEAP' && (form === 'boar' || form === 'twins');
    }

    static #attackCue(form, action, pattern, ready) {
        if (action.kind === 'BOLT') return pattern.name + ' · ' + rangedAdvice[form];
        const leap = BossHud.#leapCue(form, action, ready);
        if (leap) return pattern.name + leap;
        if (action.kind === 'SPIN' && (form === 'toad' || form === 'storm'))
            return pattern.name + (ready ? ' · 파동을 뚫고 대시!' : ' · 파동 밖으로!');
        if (action.rising) return '기상 반격 · 물러나세요!';
        if (pattern.turns > 1) return pattern.name + ' · 멀리 벗어나세요!';
        if (pattern.turns) return pattern.name + (ready ? ' · 스칠 때 대시!' : ' · 물러나세요!');
        if (action.kind === 'SLAM' && ready) return pattern.name + ' · 원 밖으로 대시!';
        return pattern.name + ' · 원 밖으로!';
    }

    static #leapCue(form, action, ready) {
        if (action.kind !== 'LEAP') return '';
        if (BossHud.#isCharge(form, action))
            return ready ? ' · 돌진에 맞춰 대시!' : ' · 경로 밖으로!';
        return form === 'wyvern' || form === 'storm' ? ' · 착지점 밖으로!' : '';
    }

    static #bossMessage({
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
        if (BossHud.#isCharge(form, action) && action.phase === 'RECOVER')
            return '돌진 종료 · 집중 공격!';
        if (!danger) return '';
        const pattern = combat.bossPatterns[action.kind];
        return personalWarning ? BossHud.#attackCue(form, action, pattern, ready) : pattern.name;
    }

    #ports;
    static createBossHud(byId, boss, combat, { form, phases }) {
        const updateMeters = new BossMeters(byId, boss, combat, phases);
        const call = byId('boss-call');
        const callText = call.querySelector('span');
        const variantTag = document.createElement('b');
        variantTag.className = 'attack-variant';
        callText.before(variantTag);
        return { boss, combat, form, updateMeters, call, callText, variantTag };
    }
    constructor(byId, boss, combat, info) {
        this.#ports = BossHud.createBossHud(byId, boss, combat, info);
    }
    updateBoss(outcome, ready, eliminated, personalWarning, markedSeeds) {
        const { boss, combat, form, updateMeters, call, callText, variantTag } = this.#ports;
        const down = !outcome && boss.state === 'DOWN';
        const remainingDown = down ? time.remainingMs(boss.downTimer) : 0;
        updateMeters.renderMeters(outcome, down, remainingDown, markedSeeds);
        const action = boss.action;
        const danger =
            action?.phase === 'WINDUP' ||
            (action?.phase === 'ACTIVE' &&
                (!action.landed || combat.bossPatterns[action.kind].turns > 0));
        const message = BossHud.#bossMessage({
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
        BossHud.paintBossCall(
            call,
            variantTag,
            callText,
            message,
            !outcome && danger && personalWarning,
            roll,
        );
        return danger;
    }
}

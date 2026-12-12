import { DUNGEON, time } from '../raid/rules.js';

function setText(element, text) {
    if (element.textContent !== text) element.textContent = text;
}

function pips(id, count) {
    const row = document.getElementById(id);
    return Array.from({ length: count }, () => row.appendChild(document.createElement('i')));
}

function seconds(remainingMs) {
    return (Math.ceil(remainingMs / 100) / 10).toFixed(1) + '초';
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

function guidance(player, inRange, hasRemnants) {
    if (player.participant.phase === 'eliminated') return '';
    if (player.hp <= 0) return '영혼이 남아 함께 싸워요';
    if (hasRemnants) return '빛나는 잔해로 이동해 영혼 회수';
    if (!inRange) return '사거리 밖 · 거수에게 다가가세요';
    return '';
}

// Render the current world, including a restored checkpoint. No timers or input prediction here.
export function createRaidHud({ boss, combat, dungeonTier, weapon, online }) {
    const byId = (id) => document.getElementById(id);
    const root = byId('hud');
    const bossHp = byId('boss-hp-fill');
    const bossPercent = byId('boss-hp-text');
    const phase = byId('boss-phase-tag');
    const call = byId('boss-call');
    const callText = call.querySelector('span');
    const stagger = byId('stagger-fill');
    const armor = pips('armor-pips', boss.armorChunks.length);
    const shots = pips('shot-pips', combat.scatterEvery);
    const lives = pips('life-pips', DUNGEON.maxRevives);
    const hp = byId('player-hp-bar');
    const hpLabel = byId('hp-label');
    const hpValue = byId('player-hp-text');
    const shieldValue = byId('player-shield');
    const lifeCount = byId('life-count');
    const soulCount = byId('soul-count');
    const party = byId('swarm-count');
    const guide = byId('raid-guide');
    const status = byId('player-status-tag');
    const dash = byId('dash-button');
    const caption = byId('dash-caption');
    const meter = byId('dash-meter');
    byId('player-lv-text').textContent = weapon;
    byId('raid-stage').textContent = dungeonTier + '단계';
    byId('raid-mode').textContent = online ? '연결 중' : '로컬';

    function updateBoss(outcome) {
        const percent = (boss.hp / boss.maxHp) * 100;
        bossHp.style.width = percent + '%';
        setText(bossPercent, Math.ceil(percent * 10) / 10 + '%');
        setText(
            phase,
            outcome === 'cleared' ? '토벌 완료' : boss.phase2 ? '코어 노출' : '고대 갑주',
        );
        const progress = Math.min(1, boss.staggerDamage / (boss.maxHp * combat.stagger.fraction));
        stagger.style.width = progress * 100 + '%';
        stagger.parentElement.setAttribute('aria-valuenow', Math.round(progress * 100));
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
        if (outcome) message = outcome === 'cleared' ? '거수 토벌 완료!' : '전투 종료';
        else if (boss.state === 'DOWN') message = '자세 붕괴 · 집중 공격!';
        else if (danger)
            message = action.rising
                ? '기상 반격 · 물러나세요!'
                : combat.bossPatterns[action.kind].name + ' · 회피하세요!';
        call.hidden = !message;
        call.classList.toggle('danger', !outcome && danger);
        setText(callText, message);
    }

    function updateDash(player, ready) {
        const remainingMs = time.remainingMs(player.dashCooldown);
        const state = dashState(player, ready);
        if (root.dataset.dash !== state) {
            root.classList.toggle('recharged', ready && root.dataset.dash === 'cooldown');
            root.dataset.dash = state;
            dash.setAttribute('aria-disabled', String(!ready));
        }
        const label = state === 'cooldown' ? seconds(remainingMs) : dashLabels[state];
        setText(caption, label);
        setText(status, ready || state === 'cooldown' ? '대시 ' + label : label);
        const fill = ready ? 1 : remainingMs > 0 ? 1 - remainingMs / player.dash.cooldownMs : 0;
        const width = Math.max(0, fill) * 100 + '%';
        meter.style.width = width;
        dash.style.setProperty('--ready', width);
    }

    return function render({
        player,
        ready,
        inRange,
        hasRemnants,
        fighters,
        activeSouls,
        souls,
        outcome,
    }) {
        updateBoss(outcome);
        updateDash(player, ready);
        const down = player.hp <= 0;
        const reviving = player.participant.phase === 'reviving';
        const shield = Math.ceil(player.shieldHp);
        const reviveMs = time.remainingMs(player.reviveRemaining);
        const value = Math.min(player.maxHp, Math.ceil(player.hp));
        root.classList.toggle('spirit-mode', down);
        setText(hpLabel, down ? '복귀' : 'HP');
        setText(
            hpValue,
            down ? (reviving ? seconds(reviveMs) : '전사') : `${value}/${player.maxHp}`,
        );
        setText(shieldValue, !down && shield > 0 ? `보호막 +${shield}` : '');
        const fraction = down
            ? reviving
                ? 1 - reviveMs / DUNGEON.reviveMs
                : 0
            : player.hp / player.maxHp;
        hp.style.width = fraction * 100 + '%';
        const revives = player.participant.revivesRemaining;
        lives.forEach((pip, i) => pip.classList.toggle('active', i < revives));
        setText(lifeCount, `${revives}/${lives.length}`);
        const charged = player.lastShotScatter && player.shotCount === 0 && player.recoilAnim > 0.4;
        const count = charged ? shots.length : player.shotCount;
        shots.forEach((pip, i) => pip.classList.toggle('active', i < count));
        byId('shot-pips').setAttribute('aria-label', `확산 사격 ${count}/${shots.length}`);
        setText(party, online ? `${fighters}명` : `전력 ${fighters}`);
        soulCount.hidden = souls === 0;
        setText(soulCount, `영혼 ${activeSouls}/${souls}`);
        setText(guide, outcome ? '' : guidance(player, inRange, hasRemnants));
    };
}

import { integerText } from './numbers.js';
import { pips, setText, seconds } from './raid-hud-dom.js';
import { RESONANCE } from '../raid/simulation/resonance.js';
import { DUNGEON, time } from '../raid/simulation/rules.js';

function remainingHealth(player, down, reviving, reviveMs) {
    if (!down) return player.hp / player.maxHp;
    return reviving ? 1 - reviveMs / DUNGEON.reviveMs : 0;
}

function createVitals(byId, root) {
    const lives = pips('life-pips', DUNGEON.maxRevives);
    const hp = byId('player-hp-bar');
    const hpLabel = byId('hp-label');
    const hpValue = byId('player-hp-text');
    const shieldValue = byId('player-shield');
    const lifeCount = byId('life-count');
    return function updateVitals(player, down) {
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
        const fraction = remainingHealth(player, down, reviving, reviveMs);
        hp.style.transform = 'scaleX(' + fraction + ')';
        const revives = player.participant.revivesRemaining;
        lives.forEach((pip, i) => pip.classList.toggle('active', i < revives));
        setText(lifeCount, `${revives}/${lives.length}`);
    };
}

function createShotMeter(byId, root, combat) {
    const shots = pips('shot-pips', Math.max(5, combat.scatterEvery));
    return function updateShots(player, down) {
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
    };
}

export function createRaidPlayerHud(byId, root, combat) {
    const vitals = createVitals(byId, root);
    const shots = createShotMeter(byId, root, combat);
    const gauge = byId('resonance-gauge');
    gauge.max = RESONANCE.volleys;
    return function updatePlayer(player) {
        const charge = player.resonanceCharge ?? 0;
        if (gauge.value !== charge) gauge.value = charge;
        gauge.parentElement.toggleAttribute('data-charged', charge >= RESONANCE.volleys);
        const down = player.hp <= 0;
        vitals(player, down);
        shots(player, down);
    };
}

import { RaidNumbers } from './numbers.js';
import { HudDom } from './raid-hud-dom.js';

import { RESONANCE } from '../raid/simulation/resonance.js';
import { DUNGEON, time } from '../raid/simulation/rules.js';

class PlayerVitals {
    static #remainingHealth(player, down, reviving, reviveMs) {
        if (!down) return player.hp / player.maxHp;
        return reviving ? 1 - reviveMs / DUNGEON.reviveMs : 0;
    }

    #ports;
    constructor(byId, root) {
        const lives = HudDom.pips('life-pips', DUNGEON.maxRevives);
        const hp = byId('player-hp-bar');
        const hpLabel = byId('hp-label');
        const hpValue = byId('player-hp-text');
        const shieldValue = byId('player-shield');
        const lifeCount = byId('life-count');
        this.#ports = { root, lives, hp, hpLabel, hpValue, shieldValue, lifeCount };
    }
    updateVitals(player, down) {
        const { root, lives, hp, hpLabel, hpValue, shieldValue, lifeCount } = this.#ports;
        const reviving = player.participant.phase === 'reviving';
        const shield = player.shieldHp;
        const reviveMs = time.remainingMs(player.reviveRemaining);
        const maxHp = RaidNumbers.integerText(player.maxHp);
        const value = RaidNumbers.integerText(Math.max(1, player.hp));
        root.classList.toggle('spirit-mode', down);
        HudDom.setText(hpLabel, down ? '복귀' : 'HP');
        HudDom.setText(
            hpValue,
            down ? (reviving ? RaidNumbers.seconds(reviveMs) : '전사') : `${value}/${maxHp}`,
        );
        HudDom.setText(
            shieldValue,
            !down && shield > 0
                ? `보호막 ${RaidNumbers.integerText(shield, { signed: true, small: true })}`
                : '',
        );
        const fraction = PlayerVitals.#remainingHealth(player, down, reviving, reviveMs);
        hp.style.transform = 'scaleX(' + fraction + ')';
        const revives = player.participant.revivesRemaining;
        lives.forEach((pip, i) => pip.classList.toggle('active', i < revives));
        HudDom.setText(lifeCount, `${revives}/${lives.length}`);
    }
}

class PlayerShotMeter {
    #ports;
    constructor(byId, root, combat) {
        const shots = HudDom.pips('shot-pips', Math.max(5, combat.scatterEvery));
        this.#ports = { byId, root, combat, shots };
    }
    updateShots(player, down) {
        const { byId, root, combat, shots } = this.#ports;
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
    }
}

export class RaidPlayerHud {
    #ports;
    constructor(byId, root, combat) {
        const vitals = new PlayerVitals(byId, root);
        const shots = new PlayerShotMeter(byId, root, combat);
        const gauge = byId('resonance-gauge');
        gauge.max = RESONANCE.volleys;
        this.#ports = { vitals, shots, gauge };
    }
    updatePlayer(player) {
        const { vitals, shots, gauge } = this.#ports;
        const charge = player.resonanceCharge ?? 0;
        if (gauge.value !== charge) gauge.value = charge;
        gauge.parentElement.toggleAttribute('data-charged', charge >= RESONANCE.volleys);
        const down = player.hp <= 0;
        vitals.updateVitals(player, down);
        shots.updateShots(player, down);
    }
}

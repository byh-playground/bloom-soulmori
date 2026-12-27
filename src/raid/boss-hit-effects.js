import { SHOT } from './simulation/archer-specialties.js';
import { ResonanceRules } from './simulation/resonance.js';
import { RaidNumbers } from '../ui/numbers.js';

export class BossHitEffects {
    static #hitShake(preview, isScatter, shot) {
        if (preview) return isScatter ? 0.16 : 0.06;
        if (shot === SHOT.heavy) return 0.26;
        return shot === SHOT.burst ? 0 : 0.06;
    }

    static #numberSize(volley, ownVolley, preview, isScatter, shot, localHit) {
        if (volley) return ownVolley ? '15px' : '12px';
        if (preview) return isScatter ? '18px' : '14px';
        if (!localHit) return '14px';
        if (shot === SHOT.heavy) return '21px';
        return isScatter ? '17px' : '14px';
    }

    static #numberClass(volley, ownVolley, preview, ownSeedBurst, localHit, ally) {
        if (volley) return ownVolley || preview ? 'volley-hit-pop' : 'volley-hit-pop ally-hit-pop';
        if (ownSeedBurst) return 'seed-burst-pop';
        return preview || localHit || ally ? '' : 'ally-hit-pop';
    }

    static #debrisCount(impact, localHit, attacker, preview, isScatter) {
        if (impact?.count != null) return impact.count;
        if (localHit || attacker.isUserSoul || (preview && attacker.isPlayer))
            return isScatter ? 3 : 2;
        return 1;
    }

    #showNumber(
        THREE,
        boss,
        preview,
        spawnComicText,
        triggerShake,
        hitPos,
        attacker,
        localHit,
        playerId,
        isScatter,
        shot,
        volley,
        impact,
        dealt,
    ) {
        if (!(volley || attacker.isPlayer || (attacker.isUserSoul && isScatter))) return;
        if (localHit) triggerShake(BossHitEffects.#hitShake(preview, isScatter, shot));
        const ownSeedBurst = !preview && localHit && shot === 'seedBurst';
        const ally = attacker.ownerId === playerId;
        const ownVolley = volley && (localHit || ally);
        // Leave the space over the boss clear during a projectile launch.
        const popAt =
            !volley && boss.action?.kind === 'BOLT'
                ? hitPos.clone().add(new THREE.Vector3(2.6, 0, -2.6))
                : hitPos;
        const damagePop = spawnComicText(
            popAt,
            ownSeedBurst
                ? `씨앗 폭발 ${RaidNumbers.integerText(dealt)}`
                : RaidNumbers.integerText(dealt),
            impact?.text ?? (attacker.isUserSoul ? '#c4b5fd' : isScatter ? '#fde047' : '#e0f2fe'),
            BossHitEffects.#numberSize(volley, ownVolley, preview, isScatter, shot, localHit),
            BossHitEffects.#numberClass(volley, ownVolley, preview, ownSeedBurst, localHit, ally),
            volley,
        );
        damagePop?.classList.add('boss-hit-pop');
    }
    #showPhaseChange(
        THREE,
        boss,
        form,
        encounter,
        spawnShockwaveRing,
        spawnComicText,
        triggerShake,
    ) {
        spawnShockwaveRing(boss.root.position, 8.5, form === 'bear' ? 0xffbd35 : 0x38bdf8);
        spawnComicText(
            boss.root.position.clone().add(new THREE.Vector3(0, 4.5, 0)),
            encounter.phases[1] + '!',
            form === 'bear' ? '#ffda73' : '#7dd3fc',
            '25px',
        );
        triggerShake(0.75);
    }

    #breakArmor(THREE, boss, form, cue, spawnDebris, spawnComicText, triggerShake) {
        const brokenCount = Math.floor((1 - boss.hp / boss.maxHp) * boss.armorChunks.length + 1e-8);
        boss.armorChunks.forEach((chunk, idx) => {
            if (idx >= brokenCount || !chunk.visible) return;
            chunk.visible = false;
            cue('break');
            const wp = chunk.getWorldPosition(new THREE.Vector3());
            spawnDebris(wp, 0xfbbf24, 15, 11);
            spawnComicText(
                wp,
                form === 'bear' ? '이끼 갑옷 파괴!' : '갑주 파쇄!',
                '#fde047',
                '21px',
            );
            triggerShake(0.5);
        });
    }

    #ports;
    constructor(
        THREE,
        {
            boss,
            form,
            encounter,
            preview,
            archerImpact,
            chestMain,
            cue,
            spawnDebris,
            spawnComicText,
            triggerShake,
            flashMesh,
            spawnShockwaveRing,
        },
    ) {
        this.#ports = {
            THREE,
            boss,
            form,
            encounter,
            preview,
            archerImpact,
            chestMain,
            cue,
            spawnDebris,
            spawnComicText,
            triggerShake,
            flashMesh,
            spawnShockwaveRing,
        };
    }
    playSound(attacker, localHit, playerId, shot, volley) {
        const { archerImpact, preview, cue } = this.#ports;
        const ownVolley = volley && (localHit || attacker.ownerId === playerId);
        const impact = volley
            ? archerImpact[ResonanceRules.arrowFamily(volley)]
            : !preview && localHit && archerImpact[shot];
        if (volley ? ownVolley : localHit) cue(impact?.sound || 'hit');
        return impact;
    }
    breakArmor() {
        const { THREE, boss, form, cue, spawnDebris, spawnComicText, triggerShake } = this.#ports;
        this.#breakArmor(THREE, boss, form, cue, spawnDebris, spawnComicText, triggerShake);
    }
    showPhaseChange() {
        const { THREE, boss, form, encounter, spawnShockwaveRing, spawnComicText, triggerShake } =
            this.#ports;
        this.#showPhaseChange(
            THREE,
            boss,
            form,
            encounter,
            spawnShockwaveRing,
            spawnComicText,
            triggerShake,
        );
    }
    showImpact(hitPos, attacker, localHit, playerId, isScatter, shot, volley, impact, dealt) {
        const {
            THREE,
            boss,
            preview,
            chestMain,
            flashMesh,
            spawnDebris,
            spawnComicText,
            triggerShake,
        } = this.#ports;
        flashMesh(boss.phase2 ? boss.coreMesh : chestMain, 0.065);
        spawnDebris(
            hitPos,
            impact?.color ?? (isScatter ? 0xfde047 : 0x7dd3fc),
            BossHitEffects.#debrisCount(impact, localHit, attacker, preview, isScatter),
            impact?.force ?? (isScatter ? 7 : 4),
        );
        this.#showNumber(
            THREE,
            boss,
            preview,
            spawnComicText,
            triggerShake,
            hitPos,
            attacker,
            localHit,
            playerId,
            isScatter,
            shot,
            volley,
            impact,
            dealt,
        );
    }
}
export function createBossHitEffects(...args) {
    return new BossHitEffects(...args);
}

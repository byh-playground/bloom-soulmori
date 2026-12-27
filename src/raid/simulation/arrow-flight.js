import { SHOT } from './archer-specialties.js';
import { ResonanceRules } from './resonance.js';

export class RaidArrowFlight {
    #ports;
    #scratch;
    constructor(THREE, ports) {
        this.#ports = ports;
        this.#scratch = {
            previous: new THREE.Vector3(),
            arc: new THREE.Vector3(),
            direction: new THREE.Vector3(),
            facing: new THREE.Matrix4(),
        };
    }
    static #cueResonanceLaunch(ar, readPlayer, cue) {
        if (ar.shot === SHOT.resonance && ar.shooter === readPlayer()) {
            const family = ResonanceRules.arrowFamily(ar);
            cue(family === SHOT.heavy ? 'scatter' : family === SHOT.seed ? 'seedHit' : 'quickHit');
        }
    }

    advance(dt) {
        const { projectiles, readPlayer, cue, isReplaying, resolveArrowImpact, raid, stuckArrows } =
            this.#ports;
        for (let i = projectiles.length - 1; i >= 0; i--) {
            const ar = projectiles.at(i);
            const waiting = ar.age < -1e-8;
            ar.addAge(dt);
            if (ar.age < -1e-8) continue;
            if (waiting && ResonanceRules.isResonance(ar.shot)) {
                ar.launchFromCurrentMuzzle();
            }
            if (waiting) RaidArrowFlight.#cueResonanceLaunch(ar, readPlayer, cue);
            const t = projectiles.arrowProgress(ar);

            ar.trace(t, this.#scratch, isReplaying);
            if (t >= 1) {
                resolveArrowImpact(ar);
                projectiles.removeAt(i, ar);
                if (raid.status !== 'playing') return;
            }
        }

        // 이미 표시한 예측 구간을 다시 계산해도 장식용 화살의 수명은 한 번만 흐른다.
        if (!isReplaying()) stuckArrows.advance(dt);
    }
}
